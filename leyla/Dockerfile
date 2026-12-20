# Leyla, the reporter of /haber: FreyaTTS-small (Apache-2.0), a Turkish
# speech engine, behind a tiny HTTP server. Runs on the CPU, entirely offline.
# Versions and checksums are pinned: the build fails if a download ever changes.
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34
WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir --root-user-action=ignore -r requirements.txt \
    # Only its audio decoder is used, so skip its training and web UI dependencies.
    && pip install --no-cache-dir --root-user-action=ignore --no-deps voxcpm==2.0.3

# Made here so it stays readable: --chmod below would also apply to a folder ADD creates.
RUN mkdir /models

# https://github.com/freyavoiceai/FreyaTTS
ADD https://github.com/freyavoiceai/FreyaTTS.git#146d36c1cb6660646be57d31339db4eed9315de3 /opt/freyatts
ADD --chmod=644 --checksum=sha256:898c9a951a20f960e0936d4e222c2a4044d383f5691efa1a614d812812956a67 \
    https://huggingface.co/freyavoice/Freya-TTS/resolve/d124e07493615208f58bdd21d432736849ee4230/config.json /models/config.json
ADD --chmod=644 --checksum=sha256:9e5828ce9eb6aaf197adc5cb098e2e80e8ff301d238add631418c5557fa08b22 \
    https://huggingface.co/freyavoice/Freya-TTS/resolve/d124e07493615208f58bdd21d432736849ee4230/model.safetensors /models/model.safetensors
# Its audio decoder, from https://huggingface.co/openbmb/VoxCPM2 (Apache-2.0)
ADD --chmod=644 --checksum=sha256:94b5d51e107e0507d4acc976cfdadb64edd6fd06d1f751dadbf2fd1594274bf1 \
    https://huggingface.co/openbmb/VoxCPM2/resolve/7936080b41163874f38610f46f438e2c0757f9fd/audiovae.pth /models/audiovae.pth

COPY server.py ./

ENV PYTHONPATH=/opt/freyatts \
    PYTHONUNBUFFERED=1 \
    HF_HUB_OFFLINE=1 \
    NUMBA_CACHE_DIR=/tmp/numba

USER nobody
EXPOSE 8000
CMD ["python", "server.py"]
