from __future__ import annotations

import os
from dataclasses import dataclass
from typing import List, Tuple

import cv2
import numpy as np
import onnxruntime as ort

# COCO classes relevant to road traffic monitoring
TARGET_CLASSES: dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
    9: "traffic_light",
    67: "cell_phone",
}


@dataclass
class Detection:
    bbox: Tuple[float, float, float, float]  # x1, y1, x2, y2
    score: float
    class_id: int
    class_name: str


def _preprocess(img: np.ndarray, input_size: Tuple[int, int] = (640, 640)) -> tuple[np.ndarray, float]:
    """Megvii YOLOX official letterbox preprocessing (BGR raw 0..255 float32 CHW)."""
    padded = np.full((input_size[0], input_size[1], 3), 114, dtype=np.uint8)
    r = min(input_size[0] / img.shape[0], input_size[1] / img.shape[1])
    resized = cv2.resize(
        img,
        (int(img.shape[1] * r), int(img.shape[0] * r)),
        interpolation=cv2.INTER_LINEAR,
    ).astype(np.uint8)
    padded[: int(img.shape[0] * r), : int(img.shape[1] * r)] = resized
    tensor = padded.transpose((2, 0, 1))
    tensor = np.ascontiguousarray(tensor, dtype=np.float32)
    return tensor, r


def _decode_outputs(outputs: np.ndarray, img_size: Tuple[int, int] = (640, 640)) -> np.ndarray:
    """Decode YOLOX raw anchor-free output grid into pixel coordinates."""
    grids = []
    expanded_strides = []
    strides = [8, 16, 32]
    hsizes = [img_size[0] // s for s in strides]
    wsizes = [img_size[1] // s for s in strides]

    for hsize, wsize, stride in zip(hsizes, wsizes, strides):
        xv, yv = np.meshgrid(np.arange(wsize), np.arange(hsize))
        grid = np.stack((xv, yv), 2).reshape(1, -1, 2)
        grids.append(grid)
        shape = grid.shape[:2]
        expanded_strides.append(np.full((*shape, 1), stride))

    grids = np.concatenate(grids, 1)
    expanded_strides = np.concatenate(expanded_strides, 1)
    out = outputs.copy()
    out[..., :2] = (out[..., :2] + grids) * expanded_strides
    out[..., 2:4] = np.exp(out[..., 2:4]) * expanded_strides
    return out


def _nms(boxes: np.ndarray, scores: np.ndarray, nms_thr: float) -> List[int]:
    x1 = boxes[:, 0]
    y1 = boxes[:, 1]
    x2 = boxes[:, 2]
    y2 = boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1 + 1.0) * np.maximum(0.0, y2 - y1 + 1.0)
    order = scores.argsort()[::-1]
    keep: List[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        w = np.maximum(0.0, xx2 - xx1 + 1.0)
        h = np.maximum(0.0, yy2 - yy1 + 1.0)
        inter = w * h
        ovr = inter / (areas[i] + areas[order[1:]] - inter + 1e-6)
        inds = np.where(ovr <= nms_thr)[0]
        order = order[inds + 1]
    return keep


class YoloxDetector:
    """Apache 2.0 YOLOX-S ONNX Runtime CPU detector."""

    def __init__(
        self,
        model_path: str,
        input_size: Tuple[int, int] = (640, 640),
        score_thr: float = 0.20,
        nms_thr: float = 0.45,
        intra_op_threads: int = 2,
    ):
        if not os.path.exists(model_path):
            raise FileNotFoundError(f"YOLOX model not found: {model_path}")
        self.input_size = input_size
        self.score_thr = score_thr
        self.nms_thr = nms_thr
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            model_path, sess_options=opts, providers=["CPUExecutionProvider"]
        )
        self.input_name = self.session.get_inputs()[0].name

    def detect(self, frame_bgr: np.ndarray) -> List[Detection]:
        h_orig, w_orig = frame_bgr.shape[:2]
        tensor, ratio = _preprocess(frame_bgr, self.input_size)
        raw_out = self.session.run(None, {self.input_name: tensor[None, :, :, :]})[0]
        preds = _decode_outputs(raw_out, self.input_size)[0]

        boxes_cxcywh = preds[:, :4]
        scores_all = preds[:, 4:5] * preds[:, 5:]

        cls_inds = scores_all.argmax(axis=1)
        cls_scores = scores_all.max(axis=1)
        valid_mask = cls_scores >= self.score_thr
        if not np.any(valid_mask):
            return []

        boxes_cxcywh = boxes_cxcywh[valid_mask]
        cls_inds = cls_inds[valid_mask]
        cls_scores = cls_scores[valid_mask]

        xyxy = np.empty_like(boxes_cxcywh)
        xyxy[:, 0] = (boxes_cxcywh[:, 0] - boxes_cxcywh[:, 2] / 2.0) / ratio
        xyxy[:, 1] = (boxes_cxcywh[:, 1] - boxes_cxcywh[:, 3] / 2.0) / ratio
        xyxy[:, 2] = (boxes_cxcywh[:, 0] + boxes_cxcywh[:, 2] / 2.0) / ratio
        xyxy[:, 3] = (boxes_cxcywh[:, 1] + boxes_cxcywh[:, 3] / 2.0) / ratio
        xyxy[:, 0] = np.clip(xyxy[:, 0], 0, w_orig)
        xyxy[:, 1] = np.clip(xyxy[:, 1], 0, h_orig)
        xyxy[:, 2] = np.clip(xyxy[:, 2], 0, w_orig)
        xyxy[:, 3] = np.clip(xyxy[:, 3], 0, h_orig)

        results: List[Detection] = []
        for cls_id, cls_name in TARGET_CLASSES.items():
            idx = np.where(cls_inds == cls_id)[0]
            if idx.size == 0:
                continue
            keep = _nms(xyxy[idx], cls_scores[idx], self.nms_thr)
            for k in keep:
                b = xyxy[idx[k]]
                results.append(
                    Detection(
                        bbox=(float(b[0]), float(b[1]), float(b[2]), float(b[3])),
                        score=float(cls_scores[idx[k]]),
                        class_id=int(cls_id),
                        class_name=cls_name,
                    )
                )
        return results

    def detect_classes(
        self,
        frame_bgr: np.ndarray,
        allowed_class_ids: set[int],
        score_thr: float = 0.22,
    ) -> List[Detection]:
        """Run YOLOX inference and return only detections for specific COCO class IDs."""
        if frame_bgr is None or frame_bgr.size == 0:
            return []
        h_orig, w_orig = frame_bgr.shape[:2]
        tensor, ratio = _preprocess(frame_bgr, self.input_size)
        raw_out = self.session.run(None, {self.input_name: tensor[None, :, :, :]})[0]
        preds = _decode_outputs(raw_out, self.input_size)[0]

        boxes_cxcywh = preds[:, :4]
        scores_all = preds[:, 4:5] * preds[:, 5:]

        cls_inds = scores_all.argmax(axis=1)
        cls_scores = scores_all.max(axis=1)
        valid_mask = cls_scores >= score_thr
        if not np.any(valid_mask):
            return []

        boxes_cxcywh = boxes_cxcywh[valid_mask]
        cls_inds = cls_inds[valid_mask]
        cls_scores = cls_scores[valid_mask]

        xyxy = np.empty_like(boxes_cxcywh)
        xyxy[:, 0] = (boxes_cxcywh[:, 0] - boxes_cxcywh[:, 2] / 2.0) / ratio
        xyxy[:, 1] = (boxes_cxcywh[:, 1] - boxes_cxcywh[:, 3] / 2.0) / ratio
        xyxy[:, 2] = (boxes_cxcywh[:, 0] + boxes_cxcywh[:, 2] / 2.0) / ratio
        xyxy[:, 3] = (boxes_cxcywh[:, 1] + boxes_cxcywh[:, 3] / 2.0) / ratio
        xyxy[:, 0] = np.clip(xyxy[:, 0], 0, w_orig)
        xyxy[:, 1] = np.clip(xyxy[:, 1], 0, h_orig)
        xyxy[:, 2] = np.clip(xyxy[:, 2], 0, w_orig)
        xyxy[:, 3] = np.clip(xyxy[:, 3], 0, h_orig)

        results: List[Detection] = []
        for cls_id in allowed_class_ids:
            idx = np.where(cls_inds == cls_id)[0]
            if idx.size == 0:
                continue
            cls_name = TARGET_CLASSES.get(cls_id, str(cls_id))
            keep = _nms(xyxy[idx], cls_scores[idx], self.nms_thr)
            for k in keep:
                b = xyxy[idx[k]]
                results.append(
                    Detection(
                        bbox=(float(b[0]), float(b[1]), float(b[2]), float(b[3])),
                        score=float(cls_scores[idx[k]]),
                        class_id=int(cls_id),
                        class_name=cls_name,
                    )
                )
        return results
