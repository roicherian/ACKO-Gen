# Miniapps build target. api/main.py is the same stdlib ThreadingHTTPServer
# used for local dev and the earlier Render deployment — no framework, no
# build step. Vercel's own serverless deploy (vercel.json) is unaffected by
# this file; Vercel never looks for a Dockerfile.
FROM python:3.11-slim

WORKDIR /app

# psycopg2-binary, boto3, and Pillow all ship manylinux wheels, so no
# compiler/toolchain is needed here.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV PYTHONUNBUFFERED=1
# main.py reads PORT from the environment (defaulting to 3458 only for bare
# local runs) — the platform's injected PORT is picked up automatically.
EXPOSE 3458

CMD ["python3", "api/main.py"]
