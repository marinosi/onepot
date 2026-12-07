FROM python:3.13-slim-bookworm
WORKDIR /app
RUN pip install --no-cache-dir 'psycopg[binary]==3.3.2'
COPY --chmod=755 backend/ /app/backend/
COPY --chmod=755 web/ /app/web/
ENV PYTHONDONTWRITEBYTECODE=1
EXPOSE 8080
CMD ["python", "/app/backend/server.py"]
