"""Leyla's voice over HTTP: POST Turkish text to /speak, get 48 kHz stereo s16le PCM."""

import os
from http.server import BaseHTTPRequestHandler, HTTPServer

import numpy as np
import torch

torch.set_num_threads(min(8, os.cpu_count() or 1))

import freyatts.vae

# The decoder is already in the image; don't go looking for it online.
freyatts.vae.hf_hub_download = lambda *args, **kwargs: "/models/audiovae.pth"
from freyatts import FreyaTTS

MAX_BYTES = 4_000

tts = FreyaTTS.from_pretrained("/models", device="cpu")
# Speak up to 20 words in one breath: cut into shorter pieces she sounds robotic.
tts.max_words = 20


def speak(text: str) -> bytes:
    # Emoji and the like would be read as noise.
    known = "".join(c for c in text if c in tts.char_to_id or c.isdigit() or c.isspace()).strip()
    if not any(c.isalnum() for c in known):
        raise ValueError("nothing to say")
    wav = tts.synthesize(known)
    samples = (np.clip(wav, -1, 1) * 32767).astype("<i2")
    return np.repeat(samples, 2).tobytes()


class Handler(BaseHTTPRequestHandler):
    # One request at a time (HTTPServer), so a slow client mustn't block the rest.
    timeout = 10

    def do_POST(self):
        if self.path != "/speak":
            return self.answer(404, b"not found")
        length = int(self.headers.get("content-length") or 0)
        if not 0 < length <= MAX_BYTES:
            return self.answer(413, b"too long or empty")
        try:
            self.answer(200, speak(self.rfile.read(length).decode("utf-8")), "application/octet-stream")
        except ValueError as error:
            self.answer(400, str(error).encode())

    def do_GET(self):
        self.answer(*((200, b"ok") if self.path == "/health" else (404, b"not found")))

    def answer(self, status: int, body: bytes, content_type: str = "text/plain"):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass  # what people make her say is nobody's business


speak("Merhaba.")  # the first sentence is slow: get it over with
print("Leyla is ready", flush=True)
HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
