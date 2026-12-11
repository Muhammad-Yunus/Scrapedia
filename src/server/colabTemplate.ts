export interface ColabExportParams {
  pipelineName: string;
  crawlMode?: string;
  searxngUrl?: string;
  searxngEngines?: string;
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
  const modelLiteral = JSON.stringify(params.samModel || 'auto');
  return `#!/usr/bin/env python3
"""
Scrapedia — Production Google Colab CUDA Pipeline & SAM 3.1 / 2.1 Worker
Pipeline: ${params.pipelineName}
Target Class: ${params.targetClass} | Target Dataset Count: ${params.targetCount}
Stack: OpenCV + Ultralytics SAM 3.1 / SAM 3 / SAM 2.1 (CUDA FP16) + Quality Gate + RustFS S3 Upload
"""

# Run in Google Colab cell 1:
# !pip install -q -U ultralytics torch torchvision opencv-python-headless boto3 requests pillow huggingface_hub fastapi uvicorn pydantic pyngrok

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
from PIL import Image
from botocore.client import Config

# ==========================================
# 1. Pipeline Configuration (Synced from Scrapedia UI)
# ==========================================
CONFIG = {
    "crawl_mode": ${JSON.stringify(params.crawlMode || 'searxng')},
    "searxng_url": os.environ.get("SEARXNG_URL", ${JSON.stringify(params.searxngUrl || '')}),
    "searxng_engines": ${JSON.stringify(params.searxngEngines || '')},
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
    "sam_model": ${modelLiteral},
    "sam_confidence_threshold": ${params.samConfidenceThreshold},
    "min_area_ratio": ${params.minAreaRatio},
    "max_area_ratio": ${params.maxAreaRatio},
    "annotation_format": ${JSON.stringify(params.annotationFormat || 'yolo_txt')},
    "hf_token": os.environ.get("HF_TOKEN", ""),
    "rustfs_endpoint": os.environ.get("RUSTFS_ENDPOINT", ${JSON.stringify(params.rustfsEndpoint || 'http://localhost:9000')}),
    "rustfs_bucket": os.environ.get("RUSTFS_BUCKET", ${JSON.stringify(params.rustfsBucket || 'scrapedia-datasets')}),
    "rustfs_prefix": ${JSON.stringify(params.rustfsPrefix || 'datasets/')},
    "rustfs_access_key": os.environ.get("RUSTFS_ACCESS_KEY", "YOUR_RUSTFS_ACCESS_KEY"),
    "rustfs_secret_key": os.environ.get("RUSTFS_SECRET_KEY", "YOUR_RUSTFS_SECRET_KEY"),
}

DEVICE = "cuda" if torch.cuda.is_available() else ("mps" if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available() else "cpu")
VRAM_GB = round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 2) if DEVICE == "cuda" else 0.0
print(f"[Scrapedia] Active Compute Device: {DEVICE} ({torch.cuda.get_device_name(0) if DEVICE == 'cuda' else DEVICE}, {VRAM_GB} GB VRAM)")

def resolve_sam_model_name(raw_name: str) -> str:
    legacy = {
        "sam3.1_hiera_large": "sam3.1_multiplex.pt",
        "sam3.1_hiera_base_plus": "sam3.pt",
        "sam3.1_hiera_tiny": "sam2.1_l.pt",
    }
    name = legacy.get(raw_name, raw_name or "auto")
    if name == "auto":
        return "sam3.1_multiplex.pt"
    return name

ACTIVE_SAM_MODEL = resolve_sam_model_name(CONFIG["sam_model"])
print(f"[Scrapedia] Resolved SAM_MODEL: {ACTIVE_SAM_MODEL}")

if CONFIG["hf_token"]:
    os.environ["HF_TOKEN"] = CONFIG["hf_token"]
    os.environ["HUGGING_FACE_HUB_TOKEN"] = CONFIG["hf_token"]
    try:
        from huggingface_hub import login
        login(token=CONFIG["hf_token"], add_to_git_credential=False)
        print("[HF] Authenticated with HF_TOKEN for gated SAM 3 / 3.1 weights.")
    except Exception as exc:
        print(f"[HF] Warning: huggingface_hub login failed: {exc}")

# ==========================================
# 2. Initialize Ultralytics SAM 3.1 / SAM 3 / SAM 2.1 on CUDA
# ==========================================
def load_sam_runtime():
    is_sam3 = "sam3" in ACTIVE_SAM_MODEL
    if is_sam3:
        weights_path = ACTIVE_SAM_MODEL
        if not os.path.exists(weights_path):
            repo_id = "facebook/sam3.1" if ACTIVE_SAM_MODEL == "sam3.1_multiplex.pt" else "facebook/sam3"
            tok = (CONFIG["hf_token"] or os.environ.get("HF_TOKEN") or "").strip()
            if not tok:
                raise RuntimeError(
                    f"HF_TOKEN tidak terdeteksi! Model wajib {ACTIVE_SAM_MODEL} membutuhkan HF_TOKEN dengan akses gated {repo_id}."
                )
            from huggingface_hub import hf_hub_download
            weights_path = hf_hub_download(repo_id=repo_id, filename=ACTIVE_SAM_MODEL, token=tok)
        from ultralytics.models.sam import SAM3SemanticPredictor
        overrides = {
            "conf": min(float(CONFIG["sam_confidence_threshold"]), 0.25),
            "task": "segment",
            "mode": "predict",
            "imgsz": 1008,
            "model": weights_path,
            "half": (DEVICE == "cuda"),
            "save": False,
            "verbose": False,
        }
        predictor = SAM3SemanticPredictor(overrides=overrides)
        print(f"[SAM 3] Loaded {ACTIVE_SAM_MODEL} via SAM3SemanticPredictor on {DEVICE}")
        return {"kind": "sam3", "predictor": predictor}

    from ultralytics import SAM
    try:
        from ultralytics import YOLOE
        detector = YOLOE("yoloe-11s-seg.pt")
    except Exception:
        from ultralytics import YOLOWorld
        detector = YOLOWorld("yolov8s-worldv2.pt")
    sam2 = SAM(ACTIVE_SAM_MODEL)
    print(f"[SAM 2.1] Loaded {ACTIVE_SAM_MODEL} + open-vocab box detector on {DEVICE} (no HF token needed)")
    return {"kind": "sam2", "detector": detector, "sam": sam2}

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
# 4. SAM 3.1 / 2.1 CUDA Detection & Quality Gate
# ==========================================
def verify_with_sam_cuda(
    runtime: dict,
    img_bgr: np.ndarray,
    target_class: str,
    conf_thresh: float = CONFIG["sam_confidence_threshold"],
    min_area: float = CONFIG["min_area_ratio"],
    max_area: float = CONFIG["max_area_ratio"],
):
    h, w = img_bgr.shape[:2]
    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    best_score = 0.0
    area_ratio = 0.0
    bbox = None

    with torch.inference_mode():
        if runtime["kind"] == "sam3":
            predictor = runtime["predictor"]
            predictor.set_image(img_rgb)
            results = predictor(text=[target_class])
            if results and len(results) > 0 and results[0].boxes is not None and len(results[0].boxes) > 0:
                boxes = results[0].boxes
                masks = results[0].masks
                confs = boxes.conf.detach().cpu().numpy()
                xyxyn = boxes.xyxyn.detach().cpu().numpy()
                best_idx = int(np.argmax(confs))
                best_score = float(confs[best_idx])
                x1, y1, x2, y2 = [float(v) for v in xyxyn[best_idx]]
                bw, bh = max(0.0, x2 - x1), max(0.0, y2 - y1)
                bbox = [x1 + bw / 2.0, y1 + bh / 2.0, bw, bh]
                if masks is not None and masks.data is not None and len(masks.data) > best_idx:
                    m = masks.data[best_idx].detach().cpu().numpy()
                    area_ratio = float((m > 0.5).sum()) / float(m.size or (h * w))
                else:
                    area_ratio = bw * bh
        else:
            det = runtime["detector"]
            sam2 = runtime["sam"]
            if hasattr(det, "set_classes"):
                try:
                    det.set_classes([target_class], det.get_text_pe([target_class]))
                except TypeError:
                    det.set_classes([target_class])
            det_res = det.predict(img_rgb, conf=min(conf_thresh, 0.20), device=DEVICE, verbose=False)
            if det_res and len(det_res) > 0 and det_res[0].boxes is not None and len(det_res[0].boxes) > 0:
                dboxes = det_res[0].boxes
                confs = dboxes.conf.detach().cpu().numpy()
                xyxy = dboxes.xyxy.detach().cpu().numpy()
                xyxyn = dboxes.xyxyn.detach().cpu().numpy()
                best_idx = int(np.argmax(confs))
                best_score = float(confs[best_idx])
                sam_res = sam2.predict(img_rgb, bboxes=[xyxy[best_idx].tolist()], device=DEVICE, verbose=False)
                x1, y1, x2, y2 = [float(v) for v in xyxyn[best_idx]]
                bw, bh = max(0.0, x2 - x1), max(0.0, y2 - y1)
                bbox = [x1 + bw / 2.0, y1 + bh / 2.0, bw, bh]
                if sam_res and len(sam_res) > 0 and sam_res[0].masks is not None and len(sam_res[0].masks.data) > 0:
                    m = sam_res[0].masks.data[0].detach().cpu().numpy()
                    area_ratio = float((m > 0.5).sum()) / float(m.size or (h * w))
                else:
                    area_ratio = bw * bh

    if bbox is None:
        return False, 0.0, 0.0, None, "sam3_no_object_detected"
    if best_score < conf_thresh:
        return False, best_score, area_ratio, None, f"low_sam_confidence ({best_score:.2f})"
    if not (min_area <= area_ratio <= max_area):
        return False, best_score, area_ratio, None, f"invalid_object_scale ({area_ratio:.2f})"
    return True, best_score, area_ratio, bbox, None

# ==========================================
# 5. Optional Live FastAPI Worker Mode (Remote Tunnel)
# ==========================================
def serve_colab_worker(port: int = 8000):
    import uvicorn
    from fastapi import FastAPI
    from pydantic import BaseModel

    runtime = load_sam_runtime()
    app = FastAPI(title="Scrapedia SAM 3.1 CUDA Worker")

    class VerifyReq(BaseModel):
        imageBase64: str
        mimeType: str = "image/jpeg"
        targetClass: str
        confidenceThreshold: float = 0.50
        minAreaRatio: float = 0.08
        maxAreaRatio: float = 0.88

    @app.get("/health")
    def health():
        return {"ok": True, "sam3_loaded": True, "device": DEVICE, "model": ACTIVE_SAM_MODEL}

    @app.post("/api/sam3/verify")
    def verify_endpoint(req: VerifyReq):
        raw = base64.b64decode(req.imageBase64)
        arr = np.frombuffer(raw, np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return {"passed": False, "samScore": 0.0, "areaRatio": 0.0, "bbox": [0, 0, 0, 0], "rejectReason": "invalid_image"}
        ok, score, area, bbox, reason = verify_with_sam_cuda(
            runtime, img, req.targetClass, req.confidenceThreshold, req.minAreaRatio, req.maxAreaRatio
        )
        return {
            "passed": ok,
            "samScore": round(score, 4),
            "areaRatio": round(area, 4),
            "bbox": bbox or [0, 0, 0, 0],
            "rejectReason": reason,
        }

    ngrok_token = os.environ.get("NGROK_AUTHTOKEN")
    if ngrok_token:
        from pyngrok import ngrok
        ngrok.set_auth_token(ngrok_token)
        public_url = ngrok.connect(port).public_url
        print(f"\\n[Scrapedia Worker URL] Paste into 'SAM 3.1 Detect -> Remote Colab Worker URL':\\n{public_url}\\n")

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

def search_searxng_images(query: str, pageno: int = 1):
    base = (CONFIG.get("searxng_url") or "").strip().rstrip("/")
    if not base:
        return []
    search_url = base if base.endswith("/search") else f"{base}/search"
    params = {
        "q": query,
        "categories": "images",
        "format": "json",
        "pageno": pageno,
        "safesearch": 0,
    }
    if CONFIG.get("searxng_engines"):
        params["engines"] = CONFIG["searxng_engines"]
    resp = requests.get(search_url, params=params, headers={"Accept": "application/json", "User-Agent": "Scrapedia-Colab/1.0"}, timeout=15)
    resp.raise_for_status()
    results = []
    for item in resp.json().get("results", []):
        img_url = item.get("img_src") or item.get("url")
        if img_url:
            results.append(img_url)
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
    runtime = load_sam_runtime()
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
        elif CONFIG["crawl_mode"] == "searxng":
            q = query_variants[iteration % len(query_variants)]
            pageno = (iteration // len(query_variants)) + 1
            print(f"\\n[Loop {iteration + 1}/{CONFIG['max_iterations']}] SearXNG Searching: '{q}' (page={pageno}) | Progress: {verified_count}/{CONFIG['target_count']}")
            sources = [("url", u) for u in search_searxng_images(q, pageno=pageno)]
        else:
            q = query_variants[iteration % len(query_variants)]
            offset = (iteration // len(query_variants)) * 50
            print(f"\\n[Loop {iteration + 1}/{CONFIG['max_iterations']}] Searching: '{q}' (offset={offset}) | Progress: {verified_count}/{CONFIG['target_count']}")
            urls = search_wikimedia_images(q, offset=offset, limit=50)
            if CONFIG.get("searxng_url"):
                urls = search_searxng_images(q, pageno=(iteration // len(query_variants)) + 1) + urls
            sources = [("url", u) for u in urls]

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

                ok, sam_score, area_ratio, bbox, reject_reason = verify_with_sam_cuda(runtime, img, CONFIG["target_class"])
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
    parser.add_argument("--serve", action="store_true", help="Run live SAM 3.1 CUDA FastAPI worker for split-host UI")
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
          `- **SAM_MODEL**: \`${params.samModel || 'auto'}\` (FP16 on CUDA T4/L4/A100)\n`,
          `- **Direct App Mode (Colab)**: If running the full Scrapedia web server inside Colab, select **Local Python GPU Worker (Direct)** in the SAM 3.1 Detect node — Node.js automatically spawns \`python/sam_worker.py\` on CUDA with no ngrok URL needed.\n`,
          `- **Standalone Notebook Mode**: Run the cells below directly in Colab without the web UI.\n`,
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '!pip install -q -U ultralytics torch torchvision opencv-python-headless boto3 requests pillow huggingface_hub fastapi uvicorn pydantic pyngrok\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '# Optional: set HF_TOKEN if using gated SAM 3 / SAM 3.1 weights (not required for auto / sam2.1_l.pt)\n',
          'import os\n',
          '# os.environ["HF_TOKEN"] = "hf_..."\n',
          '# os.environ["RUSTFS_ENDPOINT"] = "' + (params.rustfsEndpoint || 'http://localhost:9000') + '"\n',
          '# os.environ["RUSTFS_ACCESS_KEY"] = "YOUR_ACCESS_KEY"\n',
          '# os.environ["RUSTFS_SECRET_KEY"] = "YOUR_SECRET_KEY"\n',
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
          '### Optional: Expose Live SAM 3.1 CUDA Worker for Remote Scrapedia Web UI\n',
          'Only needed if the web UI is hosted outside Colab. Set `NGROK_AUTHTOKEN` in Colab Secrets and run `serve_colab_worker(8000)`.\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '# Uncomment to run live SAM 3.1 CUDA Worker for remote web UI:\n',
          '# serve_colab_worker(8000)\n',
        ],
      },
    ],
  };
  return JSON.stringify(notebook, null, 2);
}
