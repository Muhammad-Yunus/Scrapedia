#!/usr/bin/env python3
"""
Scrapedia — Direct Local Python GPU Worker (Ultralytics SAM 3.1 / SAM 3 / SAM 2.1 + CUDA)

Invoked directly by the Scrapedia Node.js server over stdin/stdout JSON-lines
when running the full Scrapedia application inside Google Colab or any GPU Linux host.
No ngrok or external HTTP worker URL required.

Output protocol:
  Every structured JSON response is written on stdout prefixed with "@@SCRAPEDIA_JSON@@"
  so stray library progress logs never corrupt IPC parsing.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import traceback
from typing import Any

JSON_PREFIX = "@@SCRAPEDIA_JSON@@"


def emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(f"{JSON_PREFIX}{json.dumps(payload)}\n")
    sys.stdout.flush()


def normalize_sam_model_name(raw_model: str | None) -> str:
    m = (raw_model or "auto").strip()
    legacy_map = {
        "sam3.1_hiera_large": "sam3.1_multiplex.pt",
        "sam3.1_hiera_base_plus": "sam3.pt",
        "sam3.1_hiera_tiny": "sam2.1_l.pt",
    }
    return legacy_map.get(m, m or "auto")


def detect_hardware() -> dict[str, Any]:
    info: dict[str, Any] = {
        "python": sys.version.split()[0],
        "torchInstalled": False,
        "ultralyticsInstalled": False,
        "sam3PackageInstalled": False,
        "cudaAvailable": False,
        "mpsAvailable": False,
        "device": "cpu",
        "gpuName": None,
        "vramGb": 0.0,
    }
    try:
        import torch  # type: ignore

        info["torchInstalled"] = True
        info["cudaAvailable"] = bool(torch.cuda.is_available())
        mps_backend = getattr(torch.backends, "mps", None)
        info["mpsAvailable"] = bool(mps_backend and mps_backend.is_available())
        if info["cudaAvailable"]:
            info["device"] = "cuda"
            info["gpuName"] = torch.cuda.get_device_name(0)
            props = torch.cuda.get_device_properties(0)
            info["vramGb"] = round(float(props.total_memory) / (1024**3), 2)
        elif info["mpsAvailable"]:
            info["device"] = "mps"
            info["gpuName"] = "Apple Silicon MPS"
    except Exception:
        pass

    try:
        import ultralytics  # type: ignore

        info["ultralyticsInstalled"] = True
        info["ultralyticsVersion"] = getattr(ultralytics, "__version__", "unknown")
    except Exception:
        pass

    try:
        import sam3  # noqa: F401  # type: ignore

        info["sam3PackageInstalled"] = True
    except Exception:
        pass

    return info


SAM3_HF_REPOS: dict[str, tuple[str, str]] = {
    "sam3.1_multiplex.pt": ("facebook/sam3.1", "sam3.1_multiplex.pt"),
    "sam3.pt": ("facebook/sam3", "sam3.pt"),
}


def _find_cached_sam3_weight(filename: str) -> str | None:
    if os.path.exists(filename):
        return os.path.abspath(filename)
    repo_info = SAM3_HF_REPOS.get(filename)
    if not repo_info:
        return None
    repo_id, fname = repo_info
    try:
        from huggingface_hub import hf_hub_download  # type: ignore

        return hf_hub_download(repo_id=repo_id, filename=fname, local_files_only=True)
    except Exception:
        return None


def _resolve_sam3_weight_path(filename: str, hf_token: str | None) -> str:
    cached = _find_cached_sam3_weight(filename)
    if cached:
        return cached
    repo_info = SAM3_HF_REPOS.get(filename)
    if not repo_info:
        return filename
    repo_id, fname = repo_info
    tok = (hf_token or os.environ.get("HF_TOKEN") or "").strip()
    if not tok:
        raise RuntimeError(
            f"{filename} requires HF_TOKEN with approved access to {repo_id} on Hugging Face."
        )
    from huggingface_hub import hf_hub_download  # type: ignore

    return hf_hub_download(repo_id=repo_id, filename=fname, token=tok)


def resolve_auto_model(requested_model: str, hw: dict[str, Any], hf_token: str | None = None) -> str:
    normalized = normalize_sam_model_name(requested_model)
    if normalized != "auto":
        return normalized
    return "sam3.1_multiplex.pt"


def ensure_hf_auth(hf_token: str | None) -> None:
    tok = (hf_token or os.environ.get("HF_TOKEN") or "").strip()
    if not tok:
        return
    os.environ["HF_TOKEN"] = tok
    os.environ["HUGGING_FACE_HUB_TOKEN"] = tok
    try:
        from huggingface_hub import login  # type: ignore

        login(token=tok, add_to_git_credential=False)
    except Exception:
        # Environment variables remain set for huggingface_hub / ultralytics
        pass


class SamWorkerEngine:
    def __init__(self) -> None:
        self.hw = detect_hardware()
        self.cached_key: str | None = None
        self.cached_kind: str | None = None
        self.predictor: Any = None
        self.box_detector: Any = None
        self.sam2_model: Any = None
        self.last_prompt_key: str | None = None

    def _load_model(self, requested_model: str, min_conf: float, hf_token: str | None) -> str:
        resolved = resolve_auto_model(requested_model, self.hw, hf_token)
        ensure_hf_auth(hf_token)

        if not self.hw.get("torchInstalled"):
            raise RuntimeError(
                "PyTorch is not installed in Python environment. Run inside Google Colab or install torch + ultralytics."
            )

        is_sam3 = resolved in ("sam3.1_multiplex.pt", "sam3.pt") or "sam3" in resolved
        cache_key = f"{resolved}:{round(min_conf, 2)}"
        if self.cached_key == cache_key and (
            self.predictor is not None or (self.box_detector is not None and self.sam2_model is not None)
        ):
            return resolved

        if is_sam3:
            if self.hw.get("ultralyticsInstalled"):
                try:
                    from ultralytics.models.sam import SAM3SemanticPredictor  # type: ignore

                    weights_path = _resolve_sam3_weight_path(resolved, hf_token)
                    overrides = {
                        "conf": float(min_conf),
                        "task": "segment",
                        "mode": "predict",
                        "imgsz": 1008,
                        "model": weights_path,
                        "half": bool(self.hw.get("cudaAvailable")),
                        "save": False,
                        "verbose": False,
                    }
                    self.predictor = SAM3SemanticPredictor(overrides=overrides)
                    self.cached_kind = "ultralytics_sam3"
                    self.cached_key = cache_key
                    return resolved
                except Exception as ultra_err:
                    if not self.hw.get("sam3PackageInstalled"):
                        raise RuntimeError(
                            f"Gagal memuat SAM 3.1 ({resolved}): {ultra_err}. "
                            "Pastikan HF_TOKEN terdeteksi, akses gated repo facebook/sam3.1 sudah disetujui, dan ultralytics >= 8.4.148 terpasang."
                        ) from ultra_err

            if self.hw.get("sam3PackageInstalled"):
                from sam3 import build_sam3_image_model  # type: ignore
                from sam3.model.sam3_image_processor import Sam3Processor  # type: ignore

                model = build_sam3_image_model()
                model.eval()
                self.predictor = Sam3Processor(model)
                self.cached_kind = "meta_sam3"
                self.cached_key = cache_key
                return resolved

            raise RuntimeError(
                f"Gagal menginisialisasi SAM 3.1 ({resolved}): Ultralytics SAM3SemanticPredictor tidak tersedia."
            )

        # SAM 2.1 models (no HF token needed): open-vocabulary YOLOE/YOLO-World box detector + SAM 2.1 mask refinement
        if not self.hw.get("ultralyticsInstalled"):
            raise RuntimeError(
                "Ultralytics is not installed in Python environment. Run: pip install -U ultralytics"
            )

        from ultralytics import SAM  # type: ignore

        loaded_detector = None
        yoloe_candidates = (
            ["yoloe-11l-seg.pt", "yoloe-11s-seg.pt"]
            if self.hw.get("cudaAvailable")
            else ["yoloe-11s-seg.pt"]
        )
        try:
            from ultralytics import YOLOE  # type: ignore

            for weights_name in yoloe_candidates:
                try:
                    loaded_detector = YOLOE(weights_name)
                    break
                except Exception:
                    continue
        except Exception:
            loaded_detector = None

        if loaded_detector is None:
            from ultralytics import YOLOWorld  # type: ignore

            for weights_name in ["yolov8l-worldv2.pt", "yolov8s-worldv2.pt"]:
                try:
                    loaded_detector = YOLOWorld(weights_name)
                    break
                except Exception:
                    continue

        if loaded_detector is None:
            raise RuntimeError("Failed to initialize YOLOE or YOLOWorld open-vocabulary box detector.")

        device = self.hw.get("device", "cpu")
        if hasattr(loaded_detector, "to"):
            try:
                loaded_detector.to(device)
            except Exception:
                pass

        self.box_detector = loaded_detector
        self.last_prompt_key = None
        self.sam2_model = SAM(resolved)
        self.cached_kind = "sam2_ov"
        self.cached_key = cache_key
        return resolved

    def verify_image(self, req: dict[str, Any]) -> dict[str, Any]:
        import numpy as np  # type: ignore
        import torch  # type: ignore
        from PIL import Image  # type: ignore

        raw_b64 = str(req.get("imageBase64") or "")
        raw_target_class = str(req.get("targetClass") or "object").strip()
        target_class = " ".join(raw_target_class.replace("_", " ").replace("-", " ").split()) or "object"
        requested_model = str(req.get("samModel") or "auto")
        min_conf = float(req.get("confidenceThreshold", 0.5))
        min_area = float(req.get("minAreaRatio", 0.08))
        max_area = float(req.get("maxAreaRatio", 0.88))
        hf_token = req.get("hfToken")

        img_bytes = base64.b64decode(raw_b64)
        pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
        w, h = pil_img.size

        resolved_model = self._load_model(requested_model, min(min_conf, 0.25), hf_token)

        best_score = 0.0
        best_area = 0.0
        best_bbox = [0.0, 0.0, 0.0, 0.0]
        detected = False

        if self.cached_kind == "ultralytics_sam3":
            img_np = np.array(pil_img)
            words = [w for w in target_class.split() if w]
            prompt_variants = [target_class]
            if len(words) >= 3:
                two_word = " ".join(words[-2:])
                if two_word not in prompt_variants:
                    prompt_variants.append(two_word)
            if len(words) >= 2 and len(words[-1]) >= 3 and words[-1] not in prompt_variants:
                prompt_variants.append(words[-1])

            with torch.inference_mode():
                self.predictor.set_image(img_np)
                for prompt_text in prompt_variants:
                    results = self.predictor(text=[prompt_text])
                    if results and len(results) > 0:
                        res0 = results[0]
                        boxes = getattr(res0, "boxes", None)
                        masks = getattr(res0, "masks", None)
                        if boxes is not None and boxes.conf is not None and len(boxes.conf) > 0:
                            confs = boxes.conf.detach().cpu().numpy()
                            xyxyn = boxes.xyxyn.detach().cpu().numpy()
                            best_idx = int(np.argmax(confs))
                            best_score = float(confs[best_idx])
                            x1, y1, x2, y2 = [float(v) for v in xyxyn[best_idx]]
                            bw = max(0.0, x2 - x1)
                            bh = max(0.0, y2 - y1)
                            best_bbox = [x1 + bw / 2.0, y1 + bh / 2.0, bw, bh]
                            if masks is not None and masks.data is not None and len(masks.data) > best_idx:
                                mask_arr = masks.data[best_idx].detach().cpu().numpy()
                                best_area = float((mask_arr > 0.5).sum()) / float(mask_arr.size or (w * h))
                            else:
                                best_area = bw * bh
                            detected = True
                            break

        elif self.cached_kind == "meta_sam3":
            device = self.hw.get("device", "cpu")
            with torch.inference_mode(), torch.autocast(
                device_type="cuda" if device == "cuda" else "cpu",
                dtype=torch.float16,
                enabled=(device == "cuda"),
            ):
                state = self.predictor.set_image(pil_img)
                output = self.predictor.set_text_prompt(state=state, prompt=target_class)

            scores = output.get("scores", [])
            boxes = output.get("boxes", [])
            masks = output.get("masks", [])
            if len(scores) > 0:
                scores_np = (
                    scores.detach().cpu().numpy()
                    if hasattr(scores, "detach")
                    else np.asarray(scores)
                )
                best_idx = int(np.argmax(scores_np))
                best_score = float(scores_np[best_idx])
                box = boxes[best_idx].detach().cpu().numpy() if hasattr(boxes[best_idx], "detach") else boxes[best_idx]
                x1, y1, x2, y2 = [float(v) for v in box]
                cx = ((x1 + x2) / 2.0) / w
                cy = ((y1 + y2) / 2.0) / h
                bw = (x2 - x1) / w
                bh = (y2 - y1) / h
                best_bbox = [cx, cy, bw, bh]
                if len(masks) > best_idx:
                    m = masks[best_idx].detach().cpu().numpy() if hasattr(masks[best_idx], "detach") else masks[best_idx]
                    best_area = float((m > 0.5).sum()) / float(h * w)
                else:
                    best_area = bw * bh
                detected = True

        else:
            # SAM 2.1 + open-vocabulary box proposal
            img_np = np.array(pil_img)
            device = self.hw.get("device", "cpu")
            words = [w for w in target_class.split() if w]
            prompt_variants = [target_class]
            if len(words) >= 3:
                two_word = " ".join(words[-2:])
                if two_word not in prompt_variants:
                    prompt_variants.append(two_word)
            if len(words) >= 2 and len(words[-1]) >= 3 and words[-1] not in prompt_variants:
                prompt_variants.append(words[-1])

            best_det_conf = 0.0
            best_box_px: list[float] | None = None
            best_xyxyn: list[float] | None = None

            with torch.inference_mode():
                for idx, prompt_text in enumerate(prompt_variants):
                    if hasattr(self.box_detector, "set_classes") and self.last_prompt_key != prompt_text:
                        try:
                            text_pe = self.box_detector.get_text_pe([prompt_text])
                            self.box_detector.set_classes([prompt_text], text_pe)
                        except Exception:
                            self.box_detector.set_classes([prompt_text])
                        self.last_prompt_key = prompt_text

                    scan_conf = 0.06 if idx == 0 else 0.09
                    det_res = self.box_detector.predict(
                        img_np,
                        conf=scan_conf,
                        device=device,
                        verbose=False,
                    )
                    if det_res and len(det_res) > 0 and det_res[0].boxes is not None and len(det_res[0].boxes) > 0:
                        dboxes = det_res[0].boxes
                        confs = dboxes.conf.detach().cpu().numpy()
                        xyxy = dboxes.xyxy.detach().cpu().numpy()
                        xyxyn = dboxes.xyxyn.detach().cpu().numpy()
                        top_i = int(np.argmax(confs))
                        cand_conf = float(confs[top_i])
                        if cand_conf >= (0.07 if idx == 0 else 0.10):
                            best_det_conf = cand_conf
                            best_box_px = xyxy[top_i].tolist()
                            best_xyxyn = [float(v) for v in xyxyn[top_i]]
                            break

                if best_box_px is not None and best_xyxyn is not None:
                    sam_res = self.sam2_model.predict(
                        img_np,
                        bboxes=[best_box_px],
                        device=device,
                        verbose=False,
                    )
                    x1, y1, x2, y2 = best_xyxyn
                    bw = max(0.0, x2 - x1)
                    bh = max(0.0, y2 - y1)
                    best_bbox = [x1 + bw / 2.0, y1 + bh / 2.0, bw, bh]
                    sam_iou = 0.86

                    if sam_res and len(sam_res) > 0:
                        sam0 = sam_res[0]
                        if getattr(sam0, "boxes", None) is not None and getattr(sam0.boxes, "conf", None) is not None and len(sam0.boxes.conf) > 0:
                            sam_iou = float(sam0.boxes.conf[0].detach().cpu().item())
                        if getattr(sam0, "masks", None) is not None and sam0.masks.data is not None and len(sam0.masks.data) > 0:
                            mask_arr = sam0.masks.data[0].detach().cpu().numpy() > 0.5
                            best_area = float(mask_arr.sum()) / float(mask_arr.size or (w * h))
                            ys, xs = np.where(mask_arr)
                            if len(xs) > 0 and len(ys) > 0:
                                mh, mw = mask_arr.shape[:2]
                                mx1 = float(xs.min()) / float(mw)
                                mx2 = float(xs.max() + 1) / float(mw)
                                my1 = float(ys.min()) / float(mh)
                                my2 = float(ys.max() + 1) / float(mh)
                                mbw = max(0.02, mx2 - mx1)
                                mbh = max(0.02, my2 - my1)
                                best_bbox = [mx1 + mbw / 2.0, my1 + mbh / 2.0, mbw, mbh]
                        else:
                            best_area = bw * bh

                    calibrated_det = min(1.0, best_det_conf * 2.2)
                    best_score = min(0.99, 0.40 * calibrated_det + 0.60 * sam_iou)
                    detected = True

        if not detected:
            return {
                "ok": True,
                "passed": False,
                "samScore": 0.0,
                "areaRatio": 0.0,
                "bbox": [0.0, 0.0, 0.0, 0.0],
                "rejectReason": "sam3_no_object_detected",
                "device": self.hw.get("device", "cpu"),
                "modelUsed": resolved_model,
            }

        reject_reason = None
        if best_score < min_conf:
            reject_reason = f"low_sam_confidence ({best_score:.2f} < {min_conf:.2f})"
        elif best_area < min_area or best_area > max_area:
            reject_reason = f"invalid_object_scale ({best_area:.2f})"

        return {
            "ok": True,
            "passed": reject_reason is None,
            "samScore": round(best_score, 4),
            "areaRatio": round(best_area, 4),
            "bbox": [round(v, 6) for v in best_bbox],
            "rejectReason": reject_reason,
            "device": self.hw.get("device", "cpu"),
            "modelUsed": resolved_model,
        }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--health", action="store_true")
    parser.add_argument("--model", default="auto")
    parser.add_argument("--stdio", action="store_true")
    args = parser.parse_args()

    hw = detect_hardware()
    resolved = resolve_auto_model(args.model, hw)

    if args.health:
        env_ok = bool(hw["torchInstalled"] and (hw["ultralyticsInstalled"] or hw["sam3PackageInstalled"]))
        hf_present = bool((os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or "").strip())
        needs_sam3 = resolved in ("sam3.1_multiplex.pt", "sam3.pt") or "sam3" in resolved
        weights_cached = bool(_find_cached_sam3_weight(resolved)) if needs_sam3 else True
        sam3_auth_ok = (not needs_sam3) or weights_cached or hf_present
        ready = bool(env_ok and sam3_auth_ok)

        if not env_ok:
            msg = "Python PyTorch/Ultralytics is not installed on this host. Run Scrapedia inside Google Colab GPU or install ultralytics >= 8.4.148 + torch."
        elif not sam3_auth_ok:
            repo_hint = SAM3_HF_REPOS.get(resolved, ("facebook/sam3.1", resolved))[0]
            msg = (
                f"HF_TOKEN tidak terdeteksi! Model wajib {resolved} membutuhkan HF_TOKEN "
                f"dengan akses gated repo {repo_hint} (isi di .env atau field HF_TOKEN pada node SAM 3.1 Detect)."
            )
        else:
            msg = (
                f"Local Python Worker Ready ({hw['device']}{' · ' + hw['gpuName'] if hw.get('gpuName') else ''} · model: {resolved})"
            )

        emit(
            {
                "ok": ready,
                "hardware": hw,
                "resolvedModel": resolved,
                "hfTokenEnvPresent": hf_present,
                "weightsCached": weights_cached,
                "message": msg,
            }
        )
        return

    if args.stdio:
        engine = SamWorkerEngine()
        emit({"ok": True, "ready": True, "hardware": hw})
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                cmd = req.get("cmd")
                if cmd == "ping":
                    emit({"ok": True, "pong": True, "hardware": engine.hw})
                elif cmd == "verify":
                    res = engine.verify_image(req)
                    emit(res)
                elif cmd == "exit":
                    emit({"ok": True, "bye": True})
                    break
                else:
                    emit({"ok": False, "error": f"Unknown command: {cmd}"})
            except Exception as exc:
                emit(
                    {
                        "ok": False,
                        "error": str(exc),
                        "trace": traceback.format_exc(limit=4),
                    }
                )


if __name__ == "__main__":
    main()
