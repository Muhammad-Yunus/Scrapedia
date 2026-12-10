export interface ColabExportParams {
  pipelineName: string;
  crawlMode?: string;
  searchQuery: string;
  targetClass: string;
  seedUrlsText?: string;
  localFolderPath?: string;
  targetCount: number;
  resizeWidth: number;
  resizeHeight: number;
  cropMode: string;
  blurThreshold: number;
  samModel: string;
  samConfidenceThreshold: number;
  minAreaRatio: number;
  maxAreaRatio: number;
  strategyMode: string;
  maxIterations: number;
  annotationFormat?: string;
  rustfsEndpoint: string;
  rustfsBucket: string;
  rustfsPrefix: string;
}

export function generateColabPythonScript(params: ColabExportParams): string {
  return `#!/usr/bin/env python3
"""
Scrapedia — Production Google Colab CUDA Pipeline & SAM 3.1 Worker
Pipeline: ${params.pipelineName}
Target Class: ${params.targetClass} | Target Dataset Count: ${params.targetCount}
Stack: OpenCV + Meta SAM 3.1 (CUDA FP16) + Quality Gate + RustFS S3 Upload
"""

# Run in Google Colab cell 1:
# !pip install -q torch torchvision opencv-python-headless boto3 requests pillow fastapi uvicorn pydantic pyngrok
# !pip install -q git+https://github.com/facebookresearch/sam3.git

import os
import sys
import json
import base64
import hashlib
import argparse
import requests
import cv2
import numpy as np
import torch
import boto3
from botocore.client import Config

# ==========================================
# 1. Pipeline Configuration (Synced from Scrapedia UI)
# ==========================================
CONFIG = {
    "crawl_mode": ${JSON.stringify(params.crawlMode || 'multi_source_web')},
    "search_query": ${JSON.stringify(params.searchQuery)},
    "target_class": ${JSON.stringify(params.targetClass)},
    "seed_urls": ${JSON.stringify((params.seedUrlsText || '').split(/[\n,\s]+/).map((s) => s.trim()).filter(Boolean))},
    "local_folder_path": ${JSON.stringify(params.localFolderPath || '/content/raw_images')},
    "target_count": ${params.targetCount},
    "max_iterations": ${params.maxIterations},
    "strategy_mode": ${JSON.stringify(params.strategyMode)},
    "resize": (${params.resizeWidth}, ${params.resizeHeight}),
    "crop_mode": ${JSON.stringify(params.cropMode)},
    "blur_threshold": ${params.blurThreshold},
    "sam_model": ${JSON.stringify(params.samModel)},
    "sam_confidence_threshold": ${params.samConfidenceThreshold},
    "min_area_ratio": ${params.minAreaRatio},
    "max_area_ratio": ${params.maxAreaRatio},
    "annotation_format": ${JSON.stringify(params.annotationFormat || 'yolo_txt')},
    "rustfs_endpoint": os.environ.get("RUSTFS_ENDPOINT", ${JSON.stringify(params.rustfsEndpoint || 'http://localhost:9000')}),
    "rustfs_bucket": os.environ.get("RUSTFS_BUCKET", ${JSON.stringify(params.rustfsBucket || 'scrapedia-datasets')}),
    "rustfs_prefix": ${JSON.stringify(params.rustfsPrefix || 'datasets/')},
    "rustfs_access_key": os.environ.get("RUSTFS_ACCESS_KEY", "YOUR_RUSTFS_ACCESS_KEY"),
    "rustfs_secret_key": os.environ.get("RUSTFS_SECRET_KEY", "YOUR_RUSTFS_SECRET_KEY"),
}

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
print(f"[Scrapedia] Active Compute Device: {DEVICE} ({torch.cuda.get_device_name(0) if DEVICE == 'cuda' else 'CPU'})")

# ==========================================
# 2. Initialize SAM 3.1 Model on CUDA (Strict — No Dummy Fallback)
# ==========================================
def load_sam3_predictor():
    """
    Loads Meta SAM 3.1 model on CUDA with FP16 autocast.
    Raises RuntimeError if SAM 3.1 is not installed so fake detections are never produced.
    """
    try:
        from sam3.build_sam import build_sam3_predictor
        predictor = build_sam3_predictor(model_name=CONFIG["sam_model"], device=DEVICE)
        print(f"[SAM 3.1] Loaded {CONFIG['sam_model']} on {DEVICE}")
        return predictor
    except ImportError as exc:
        raise RuntimeError(
            "Meta SAM 3.1 is not installed. Run: !pip install -q git+https://github.com/facebookresearch/sam3.git"
        ) from exc

# ==========================================
# 3. OpenCV Preprocessing, Blur Gate & BBox Remapping
# ==========================================
def compute_dhash(image_bgr: np.ndarray, hash_size: int = 8) -> str:
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    resized = cv2.resize(gray, (hash_size + 1, hash_size))
    diff = resized[:, 1:] > resized[:, :-1]
    return "".join(["1" if v else "0" for v in diff.flatten()])

def letterbox_resize(image_bgr: np.ndarray, target_wh: tuple[int, int]):
    tw, th = target_wh
    h, w = image_bgr.shape[:2]
    scale = min(tw / w, th / h)
    nw, nh = int(w * scale), int(h * scale)
    resized = cv2.resize(image_bgr, (nw, nh), interpolation=cv2.INTER_AREA)
    canvas = np.full((th, tw, 3), 114, dtype=np.uint8)
    dx, dy = (tw - nw) // 2, (th - nh) // 2
    canvas[dy:dy + nh, dx:dx + nw] = resized
    return canvas, scale, dx, dy

def transform_image_and_bbox(image_bgr: np.ndarray, bbox: list[float], target_wh: tuple[int, int], crop_mode: str):
    tw, th = target_wh
    oh, ow = image_bgr.shape[:2]
    cx, cy, bw, bh = bbox

    if crop_mode == "sam_bbox_crop":
        crop_w = int(np.clip(bw * ow * 1.35, 64, ow))
        crop_h = int(np.clip(bh * oh * 1.35, 64, oh))
        left = int(np.clip(cx * ow - crop_w / 2.0, 0, max(0, ow - crop_w)))
        top = int(np.clip(cy * oh - crop_h / 2.0, 0, max(0, oh - crop_h)))
        patch = image_bgr[top:top + crop_h, left:left + crop_w]
        canvas, scale, dx, dy = letterbox_resize(patch, (tw, th))
        bx1 = (cx - bw / 2.0) * ow - left
        by1 = (cy - bh / 2.0) * oh - top
        bx2 = (cx + bw / 2.0) * ow - left
        by2 = (cy + bh / 2.0) * oh - top
        nx1 = np.clip((bx1 * scale + dx) / tw, 0.01, 0.99)
        ny1 = np.clip((by1 * scale + dy) / th, 0.01, 0.99)
        nx2 = np.clip((bx2 * scale + dx) / tw, 0.01, 0.99)
        ny2 = np.clip((by2 * scale + dy) / th, 0.01, 0.99)
        return canvas, [float((nx1 + nx2) / 2), float((ny1 + ny2) / 2), float(max(0.02, nx2 - nx1)), float(max(0.02, ny2 - ny1))]

    canvas, scale, dx, dy = letterbox_resize(image_bgr, (tw, th))
    new_cx = np.clip((cx * ow * scale + dx) / tw, 0.01, 0.99)
    new_cy = np.clip((cy * oh * scale + dy) / th, 0.01, 0.99)
    new_bw = np.clip((bw * ow * scale) / tw, 0.02, 0.98)
    new_bh = np.clip((bh * oh * scale) / th, 0.02, 0.98)
    return canvas, [float(new_cx), float(new_cy), float(new_bw), float(new_bh)]

def opencv_decode_and_blur_check(img_bytes: bytes):
    arr = np.frombuffer(img_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return None, 0.0, "decode_failed"
    h, w = img.shape[:2]
    if min(h, w) < 256:
        return None, 0.0, "resolution_too_low"
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if blur_var < CONFIG["blur_threshold"]:
        return None, blur_var, f"blurry_image ({blur_var:.1f} < {CONFIG['blur_threshold']})"
    return img, blur_var, None

# ==========================================
# 4. SAM 3.1 CUDA Detection & Quality Gate
# ==========================================
def verify_with_sam31_cuda(
    predictor,
    img_bgr: np.ndarray,
    target_class: str,
    conf_thresh: float = CONFIG["sam_confidence_threshold"],
    min_area: float = CONFIG["min_area_ratio"],
    max_area: float = CONFIG["max_area_ratio"],
):
    h, w = img_bgr.shape[:2]
    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    with torch.inference_mode(), torch.autocast(device_type=DEVICE, dtype=torch.float16, enabled=(DEVICE == "cuda")):
        predictor.set_image(img_rgb)
        masks, scores, boxes = predictor.predict(text_prompt=target_class)

    if len(scores) == 0:
        return False, 0.0, 0.0, None, "sam3_no_object_detected"

    best_idx = int(np.argmax(scores))
    best_score = float(scores[best_idx])
    best_mask = masks[best_idx]
    area_ratio = float(best_mask.sum()) / float(h * w)
    x1, y1, x2, y2 = [float(v) for v in boxes[best_idx]]

    if best_score < conf_thresh:
        return False, best_score, area_ratio, None, f"low_sam_confidence ({best_score:.2f})"
    if not (min_area <= area_ratio <= max_area):
        return False, best_score, area_ratio, None, f"invalid_object_scale ({area_ratio:.2f})"

    cx = ((x1 + x2) / 2.0) / w
    cy = ((y1 + y2) / 2.0) / h
    bw = (x2 - x1) / w
    bh = (y2 - y1) / h
    return True, best_score, area_ratio, [cx, cy, bw, bh], None

# ==========================================
# 5. Live FastAPI SAM 3.1 Worker Mode (Connect Scrapedia UI -> Colab GPU)
# ==========================================
def serve_colab_worker(port: int = 8000):
    import uvicorn
    from fastapi import FastAPI
    from pydantic import BaseModel

    predictor = load_sam3_predictor()
    app = FastAPI(title="Scrapedia SAM 3.1 CUDA Worker")

    class VerifyReq(BaseModel):
        imageBase64: str
        mimeType: str = "image/jpeg"
        targetClass: str
        confidenceThreshold: float = 0.82
        minAreaRatio: float = 0.08
        maxAreaRatio: float = 0.88

    @app.get("/health")
    def health():
        return {"ok": True, "sam3_loaded": True, "device": DEVICE, "model": CONFIG["sam_model"]}

    @app.post("/api/sam3/verify")
    def verify_endpoint(req: VerifyReq):
        raw = base64.b64decode(req.imageBase64)
        arr = np.frombuffer(raw, np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return {"passed": False, "samScore": 0.0, "areaRatio": 0.0, "bbox": [0, 0, 0, 0], "rejectReason": "invalid_image"}
        ok, score, area, bbox, reason = verify_with_sam31_cuda(
            predictor, img, req.targetClass, req.confidenceThreshold, req.minAreaRatio, req.maxAreaRatio
        )
        return {
            "passed": ok,
            "samScore": round(score, 4),
            "areaRatio": round(area, 4),
            "bbox": bbox or [0, 0, 0, 0],
            "rejectReason": reason,
        }

    # Optional ngrok tunnel when NGROK_AUTHTOKEN is set in Colab Secrets
    ngrok_token = os.environ.get("NGROK_AUTHTOKEN")
    if ngrok_token:
        from pyngrok import ngrok
        ngrok.set_auth_token(ngrok_token)
        public_url = ngrok.connect(port).public_url
        print(f"\\n[Scrapedia Worker URL] Paste into 'SAM 3.1 Detect -> Colab CUDA Worker URL':\\n{public_url}\\n")

    uvicorn.run(app, host="0.0.0.0", port=port)

# ==========================================
# 6. Standalone Colab Batch Runner -> RustFS S3
# ==========================================
def search_wikimedia_images(query: str, offset: int = 0, limit: int = 50):
    url = "https://commons.wikimedia.org/w/api.php"
    params = {
        "action": "query",
        "generator": "search",
        "gsrnamespace": 6,
        "gsrsearch": query,
        "gsrlimit": limit,
        "gsroffset": offset,
        "prop": "imageinfo",
        "iiprop": "url|size|mime",
        "format": "json",
    }
    resp = requests.get(url, params=params, headers={"User-Agent": "Scrapedia-Colab/1.0"}, timeout=15)
    pages = resp.json().get("query", {}).get("pages", {})
    results = []
    for p in pages.values():
        info = (p.get("imageinfo") or [{}])[0]
        if info.get("mime", "").startswith("image/") and info.get("url"):
            results.append(info["url"])
    return results

def run_scrapedia_loop():
    s3_client = boto3.client(
        "s3",
        endpoint_url=CONFIG["rustfs_endpoint"],
        aws_access_key_id=CONFIG["rustfs_access_key"],
        aws_secret_access_key=CONFIG["rustfs_secret_key"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        region_name="us-east-1",
    )
    predictor = load_sam3_predictor()
    seen_hashes = set()
    verified_count = 0
    coco_images = []
    coco_annotations = []
    query_variants = [
        CONFIG["search_query"],
        f"{CONFIG['search_query']} industrial",
        f"{CONFIG['search_query']} outdoor",
        f"{CONFIG['search_query']} close up",
        f"{CONFIG['search_query']} warehouse",
    ]

    for iteration in range(CONFIG["max_iterations"]):
        if verified_count >= CONFIG["target_count"]:
            break

        sources = []
        if CONFIG["crawl_mode"] == "local_folder_colab":
            if iteration > 0:
                break
            root_dir = CONFIG["local_folder_path"]
            print(f"\\n[Local Folder Mode] Scanning '{root_dir}' recursively...")
            for dirpath, _, filenames in os.walk(root_dir):
                for fn in filenames:
                    if fn.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                        sources.append(("file", os.path.join(dirpath, fn)))
        elif CONFIG["crawl_mode"] == "seed_urls":
            if iteration > 0:
                break
            print(f"\\n[Seed URLs Mode] Fetching {len(CONFIG['seed_urls'])} configured URLs...")
            sources = [("url", u) for u in CONFIG["seed_urls"]]
        else:
            q = query_variants[iteration % len(query_variants)]
            offset = (iteration // len(query_variants)) * 50
            print(f"\\n[Loop {iteration + 1}/{CONFIG['max_iterations']}] Searching: '{q}' (offset={offset}) | Progress: {verified_count}/{CONFIG['target_count']}")
            sources = [("url", u) for u in search_wikimedia_images(q, offset=offset, limit=50)]

        for src_type, src_val in sources:
            if verified_count >= CONFIG["target_count"]:
                break
            try:
                if src_type == "file":
                    with open(src_val, "rb") as f:
                        raw_bytes = f.read()
                else:
                    r = requests.get(src_val, timeout=10, headers={"User-Agent": "Scrapedia-Colab/1.0"})
                    if r.status_code != 200:
                        continue
                    raw_bytes = r.content
                img, blur_score, err = opencv_decode_and_blur_check(raw_bytes)
                if err is not None:
                    continue
                dhash = compute_dhash(img)
                if dhash in seen_hashes:
                    continue
                seen_hashes.add(dhash)
                img_url = src_val

                ok, sam_score, area_ratio, bbox, reject_reason = verify_with_sam31_cuda(predictor, img, CONFIG["target_class"])
                if not ok or bbox is None:
                    continue

                processed, final_bbox = transform_image_and_bbox(img, bbox, CONFIG["resize"], CONFIG["crop_mode"])
                _, jpg_buf = cv2.imencode(".jpg", processed, [cv2.IMWRITE_JPEG_QUALITY, 94])
                file_id = hashlib.sha1(img_url.encode()).hexdigest()[:12]
                prefix = CONFIG["rustfs_prefix"].strip("/")
                fname = f"{CONFIG['target_class']}_{file_id}.jpg"
                img_key = f"{prefix}/images/{fname}"
                lbl_key = f"{prefix}/labels/{fname.replace('.jpg', '.txt')}"

                s3_client.put_object(Bucket=CONFIG["rustfs_bucket"], Key=img_key, Body=jpg_buf.tobytes(), ContentType="image/jpeg")
                if CONFIG["annotation_format"] in ("yolo_txt", "both"):
                    yolo_line = f"0 {final_bbox[0]:.6f} {final_bbox[1]:.6f} {final_bbox[2]:.6f} {final_bbox[3]:.6f}\\n"
                    s3_client.put_object(Bucket=CONFIG["rustfs_bucket"], Key=lbl_key, Body=yolo_line.encode("utf-8"), ContentType="text/plain")

                verified_count += 1
                tw, th = CONFIG["resize"]
                coco_images.append({"id": verified_count, "file_name": fname, "width": tw, "height": th})
                bx = (final_bbox[0] - final_bbox[2] / 2) * tw
                by = (final_bbox[1] - final_bbox[3] / 2) * th
                bw_px = final_bbox[2] * tw
                bh_px = final_bbox[3] * th
                coco_annotations.append({
                    "id": verified_count,
                    "image_id": verified_count,
                    "category_id": 1,
                    "bbox": [round(bx, 2), round(by, 2), round(bw_px, 2), round(bh_px, 2)],
                    "area": round(bw_px * bh_px, 2),
                    "iscrowd": 0,
                })
                print(f"  [PASS {verified_count}/{CONFIG['target_count']}] SAM={sam_score:.3f} Blur={blur_score:.1f} -> s3://{CONFIG['rustfs_bucket']}/{img_key}")
            except Exception:
                continue

    if CONFIG["annotation_format"] in ("coco_json", "both") and coco_images:
        coco_payload = {
            "images": coco_images,
            "annotations": coco_annotations,
            "categories": [{"id": 1, "name": CONFIG["target_class"]}],
        }
        prefix = CONFIG["rustfs_prefix"].strip("/")
        s3_client.put_object(
            Bucket=CONFIG["rustfs_bucket"],
            Key=f"{prefix}/annotations/instances.json",
            Body=json.dumps(coco_payload, indent=2).encode("utf-8"),
            ContentType="application/json",
        )

    print(f"\\n[Scrapedia Complete] Uploaded {verified_count} verified object detection samples to RustFS.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--serve", action="store_true", help="Run live SAM 3.1 CUDA FastAPI worker for Scrapedia UI")
    parser.add_argument("--port", type=int, default=8000)
    args, _ = parser.parse_known_args()
    if args.serve:
        serve_colab_worker(args.port)
    else:
        run_scrapedia_loop()
`;
}

export function generateColabNotebookJson(params: ColabExportParams): string {
  const script = generateColabPythonScript(params);
  const notebook = {
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {
      colab: {
        name: `Scrapedia_${params.targetClass.replace(/\s+/g, '_')}_SAM31_CUDA.ipynb`,
        provenance: [],
        gpuType: 'T4',
      },
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      accelerator: 'GPU',
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          `# Scrapedia — ${params.pipelineName}\n`,
          `Production Object Detection Pipeline for **${params.targetClass}** (Target: **${params.targetCount}** images)\n`,
          `- OpenCV Resize (${params.resizeWidth}x${params.resizeHeight}) + Laplacian Blur Gate\n`,
          `- Meta SAM 3.1 CUDA Segmentation & Confidence Verification (strict — no dummy fallback)\n`,
          `- RustFS S3-Compatible Dataset Upload\n`,
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '!pip install -q torch torchvision opencv-python-headless boto3 requests pillow fastapi uvicorn pydantic pyngrok\n',
          '!pip install -q git+https://github.com/facebookresearch/sam3.git\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: script.split('\n').map((l) => `${l}\n`),
      },
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '### Optional: Expose Live SAM 3.1 CUDA Worker to Scrapedia UI\n',
          'Set `NGROK_AUTHTOKEN` in Colab Secrets and run `serve_colab_worker(8000)` to get a public URL for the **SAM 3.1 Detect** node.\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '# Uncomment to run live SAM 3.1 CUDA Worker for Scrapedia UI:\n',
          '# serve_colab_worker(8000)\n',
        ],
      },
    ],
  };
  return JSON.stringify(notebook, null, 2);
}
