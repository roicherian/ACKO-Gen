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
# main.py reads PORT from the environment, defaulting to 3458 only for bare
# local runs. The logs confirm the app boots fine and listens on 3458, but
# Miniapps' health check/rollout times out anyway — most likely because its
# Kubernetes probe targets the common default of 8080, not 3458. Force it
# explicitly so the app and the platform's probe agree on the same port.
ENV PORT=8080
EXPOSE 8080

CMD ["python3", "api/main.py"]
