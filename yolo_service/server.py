"""YOLOv8-OBB HTTP bridge for the browser-based MuJoCo simulation."""

import io
import os
import time
from pathlib import Path

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from ultralytics import YOLO

DEFAULT_MODEL = Path(
    "/data/mcf/nlp-pnp-robotic-arm/src/yolov8obb_object_detection/"
    "yolov8obb_object_detection/best.pt"
)
MODEL_PATH = Path(os.getenv("YOLO_MODEL_PATH", str(DEFAULT_MODEL)))
# Synthetic renders differ from the real-camera training set. Start permissive;
# production deployments can raise this through YOLO_CONFIDENCE.
CONFIDENCE = float(os.getenv("YOLO_CONFIDENCE", "0.03"))
ALLOWED_CLASSES = {
    "green_cube",
    "red_cube",
    "rubiks_cube",
    "marker",
}

if not MODEL_PATH.is_file():
    raise RuntimeError(f"YOLO model not found: {MODEL_PATH}")

model = YOLO(str(MODEL_PATH))

app = FastAPI(title="LLM Trajectory YOLOv8-OBB API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "model": str(MODEL_PATH),
        "confidence": CONFIDENCE,
        "classes": model.names,
    }


def infer(image: np.ndarray) -> list[dict]:
    result = model.predict(image, conf=CONFIDENCE, verbose=False)[0]
    if result.obb is None:
        return []

    corners = result.obb.xyxyxyxy.cpu().numpy()
    class_ids = result.obb.cls.cpu().numpy().astype(int)
    confidences = result.obb.conf.cpu().numpy()
    detections: list[dict] = []

    for points, class_id, confidence in zip(corners, class_ids, confidences):
        class_name = str(model.names[class_id])
        if class_name not in ALLOWED_CLASSES:
            continue
        detections.append(
            {
                "class_name": class_name,
                "confidence": round(float(confidence), 4),
                "coordinates": [
                    round(float(value), 2) for value in points.reshape(-1)
                ],
            }
        )
    return detections


@app.post("/detect")
async def detect(image: UploadFile = File(...)) -> dict:
    if image.content_type and not image.content_type.startswith("image/"):
        raise HTTPException(status_code=415, detail="Uploaded file must be an image")

    try:
        payload = await image.read()
        rgb = np.asarray(Image.open(io.BytesIO(payload)).convert("RGB"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image: {exc}") from exc

    detections = await run_in_threadpool(infer, rgb)
    return {
        "header": {"frame_id": "overhead_camera", "stamp": int(time.time() * 1000)},
        "yolov8_inference": detections,
    }
