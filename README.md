<div align="center">

# Scrapedia

**Visual Flow-Based Object Detection Dataset Scraper, Watermark & OpenCV Preprocessor, SAM 3.1 CUDA Gate, Active Learning Curation, Augmentation & Export Packager**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-18181B?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-PostgreSQL-C5F74F?style=for-the-badge&logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![SAM 3.1](https://img.shields.io/badge/SAM_3.1-CUDA_FP16-76B900?style=for-the-badge&logo=nvidia&logoColor=white)](https://github.com/facebookresearch/sam3)
[![OpenCV](https://img.shields.io/badge/OpenCV-Preprocess-5C3EE8?style=for-the-badge&logo=opencv&logoColor=white)](https://opencv.org/)
[![RustFS](https://img.shields.io/badge/RustFS-S3_Storage-DEA584?style=for-the-badge&logo=rust&logoColor=black)](https://rustfs.com/)

<p>
  <strong>Try in Google Colab</strong><br />
  <a href="https://colab.research.google.com/github/Muhammad-Yunus/Scrapedia/blob/main/Scrapedia_Colab_Runtime.ipynb" target="_blank"><img src="https://colab.research.google.com/assets/colab-badge.svg" alt="Open In Colab"/></a>
</p>

<p>
  <img src="public/assets/aistudio/Screenshot_2026-12-12_163455_7b77cb32.png" alt="Scrapedia Visual Flow Studio & SAM 3.1 Inspector" width="100%" />
</p>

</div>

---

**Scrapedia** automates end-to-end object detection dataset curation through an interactive visual node-based flow studio. Crawl images from Local SearXNG, Wikimedia, Openverse, Seed URLs, or Google Drive folders; block watermarked stock imagery before GPU inference; normalize and blur-filter frames with OpenCV; verify real object presence and masks using **SAM 3.1 (`sam3.1_multiplex.pt`)**; route borderline detections into an **Active Learning Review Queue**; augment verified samples with automatic bounding-box coordinate remapping; split into **`train/val/test`** with YOLO **`data.yaml`**; stream versioned artifacts to **RustFS** S3; and export ready-to-train **`.zip`**, **Hugging Face Datasets**, **Roboflow**, or **Webhook** payloads.

---

## Screenshots

### Dataset Projects & Versioning
Organize isolated dataset projects with a **4-Step Project Wizard**, opt-in/opt-out feature toggles, version branching (`v1`, `v2`, ...), structured RustFS prefixes, and quick-start templates.

![Scrapedia Dataset Projects](public/assets/aistudio/Screenshot_2026-12-12_163242_8a1d02f2.png)

### Project Dataset Gallery & Bounding Box Curation
Inspect **Approved**, **Review**, and **Rejected** dataset items with SAM 3.1 confidence scores, Laplacian sharpness metrics, interactive bounding-box overlays, and bulk curation controls.

![Scrapedia Project Dataset Gallery](public/assets/aistudio/Screenshot_2026-12-12_163505_92cae3bd.png)

### RustFS Dataset Browser (Lazy-Loaded Cross-Project Explorer)
Browse collected images, YOLO `.txt` labels, `data.yaml`, and archives grouped by project directly from RustFS S3 with lazy-loaded batches (**Load More**), multi-faceted filtering (version, type, split, analysis result), bounding-box overlays, and **Download Dataset (.zip)**.

![Scrapedia RustFS Dataset Browser](public/assets/aistudio/Screenshot_2026-12-12_163528_80983806.png)

### Resource Monitoring & Live Logs
Monitor real-time host CPU, RAM, disk footprint, GPU/SAM & Local SearXNG health, pipeline run history, and searchable live server event logs.

![Scrapedia Resource Monitoring & Logs](public/assets/aistudio/Screenshot_2026-12-12_163550_eab65b0e.png)

---

## Pipeline Nodes (13 Modular Blocks)

Scrapedia supports **13 modular node types** that can be enabled via the 4-Step Project Wizard or added and wired freely on the Studio canvas:

| # | Node | Category | Purpose & Capabilities |
| :-: | :--- | :--- | :--- |
| 1 | **Image Search** | Trigger | Crawls **Local SearXNG** (`127.0.0.1:8888`), **Hybrid Web** (SearXNG + Wikimedia + Openverse), Wikimedia Commons, Openverse, Seed URLs / HTML indexes, or a Colab local/Drive folder. |
| 2 | **Extract & Fetch** | Action | Concurrent stream downloader (`batchSize`), SSRF IP/DNS guard, MIME header validation, and SHA-256 deduplication. |
| 3 | **Watermark & Text Filter** | Pre-SAM Filter | Blocks stock-watermarked domains (`alamy.com`, `123rf.com`, `shutterstock.com`, `gettyimages.*`, `istockphoto.com`, `dreamstime.com`, `depositphotos.com`, `stock.adobe.com`, `vecteezy.com`, etc.), stock URL/title keywords, and pixel-level tiled watermark/caption banners **before** SAM 3.1 runs. |
| 4 | **OpenCV Preprocess** | Action | Resizes (`640×640`, `512×512`, `1024×1024`) via `letterbox`, `sam_bbox_crop`, or `center_crop`, checks perceptual dHash deduplication, and filters motion blur via Laplacian variance. |
| 5 | **SAM 3.1 Detect** | Action (CUDA) | Runs **mandatory SAM 3.1 (`sam3.1_multiplex.pt`)** when `auto` or SAM 3.1 is selected (strictly requires `HF_TOKEN` with `facebook/sam3.1` access — fails loudly if missing instead of silently falling back to SAM 2.1). Supports Local Python GPU worker (`python/sam_worker.py`), Remote Colab Worker URL, or Gemini Vision Gate. |
| 6 | **Quality Gate** | Action | Enforces `samConfidenceThreshold` and mask area bounds (`minAreaRatio` – `maxAreaRatio`) to reject background clutter or degenerate crops. |
| 7 | **Active Learning Gate** | Flow Control | Captures borderline samples (`reviewMinConfidence <= score < samConfidenceThreshold`), optionally runs a secondary **Gemini Vision** verification pass, or places them in the **`review`** queue for manual **Approve / Reject** curation in Dataset Gallery (`PATCH /api/dataset-items/:id`). |
| 8 | **Data Augmentation** | Action | Generates real Sharp-transformed variants from passed items: **Horizontal Flip**, **Brightness/Contrast Jitter**, and **Light Rotation (±7°)** with automatic normalized **YOLO bounding-box coordinate remapping**. |
| 9 | **Loop & Strategy** | Flow Control | Iterates upstream search queries (`multi_angle_industrial`, `diverse_context`, `strict_single_query`) across multiple batches until `targetCount` verified images are reached or `maxIterations` completes. |
| 10 | **YOLO / COCO Pack** | Action | Generates normalized YOLO `.txt` label files and/or COCO `instances.json` annotations. |
| 11 | **Train / Val / Test Split** | Action | Deterministically partitions accepted/augmented samples by configurable ratios (default **`80% train / 15% val / 5% test`**), routes S3/ZIP folders into `train/`, `val/`, `test/`, and generates **`data.yaml`**. |
| 12 | **RustFS Store** | Storage | Streams verified images, labels, and `data.yaml` directly into structured RustFS S3 prefixes (`projects/<slug>/<version>/...`). |
| 13 | **Archive / Export Packager** | Storage | Bundles images, labels, COCO JSON, `data.yaml`, and `manifest.json` into **`.data/exports/run_<runId>.zip`** (downloadable in Gallery via `GET /api/runs/:runId/export.zip` and uploaded to RustFS `exports/`), and optionally pushes to **Hugging Face Datasets**, **Roboflow Upload API**, or an SSRF-validated **Webhook POST**. |

---

## Canvas Flow Rules, Wiring & Process Termination

- **Free 4-Sided Port Wiring**: Every node exposes 4 ports (`top`, `right`, `bottom`, `left`). Drag from any port to connect, click any edge to reverse direction (**Reverse**), change color/label, or disconnect.
- **Built-in Flow Guide Block**: The Flow Studio canvas includes a collapsible **Flow Guide & Aturan Flow** comment card explaining stage order, optional nodes, and wiring rules.
- **Execution Order Validation**:
  - **Mandatory Backbone**: `Image Search → Extract & Fetch` must exist and follow upstream-to-downstream order.
  - **Optional Modules**: Every other node (`Watermark Filter`, `OpenCV Preprocess`, `SAM 3.1 Detect`, `Quality Gate`, `Active Learning Gate`, `Data Augmentation`, `Loop & Strategy`, `YOLO / COCO Pack`, `Train / Val / Test Split`, `RustFS Store`, `Archive / Export Packager`) can be omitted in the **4-Step Project Wizard** or on the canvas; the engine adapts dynamically to whichever stages are wired.
  - **Clean Termination**: Clicking **Stop / Terminate** invokes `POST /api/pipeline/stop`, aborts active network fetches, terminates the child `python/sam_worker.py` GPU process immediately, persists partial run metrics as `aborted`, and frees GPU VRAM cleanly.

---

## Project Structure

```text
scrapedia/
├── public/
│   └── assets/aistudio/                 # Application screenshots used in README
├── python/
│   └── sam_worker.py                    # Direct stdio CUDA / MPS worker (mandatory SAM 3.1 + HF_TOKEN check)
├── src/
│   ├── assets/
│   │   └── images/                      # App UI media assets
│   ├── components/
│   │   ├── AuthModal.tsx                # Username & password login / registration modal & gate
│   │   ├── DatasetGalleryModal.tsx      # Passed / Review / Rejected gallery, curation actions & ZIP download
│   │   ├── FlowCanvas.tsx               # Interactive dot-grid canvas, 4-sided port wiring & Flow Guide block
│   │   ├── ProjectsView.tsx             # Project grid, versioning & 4-Step Setup Wizard with node toggles
│   │   ├── ResourceMonitoringView.tsx   # Real-time CPU/RAM/disk, GPU/SAM & SearXNG health, run history & live logs
│   │   ├── RightDrawer.tsx              # 13-node catalog, node/edge inspector, HF & SearXNG checks, AI Help
│   │   ├── RustfsBrowserView.tsx        # Cross-project RustFS S3 dataset gallery grouped by project
│   │   ├── RustfsModal.tsx              # RustFS S3-compatible endpoint & bucket manager (opened from node/browser)
│   │   └── TerminalConsole.tsx          # Docked real-time SSE execution terminal & stage tracker
│   ├── data/
│   │   └── defaultPipeline.ts           # 13-node catalog, stock blocklist, presets & dynamic flow builder
│   ├── db/
│   │   ├── drizzle.config.ts            # Drizzle Kit PostgreSQL configuration
│   │   ├── index.ts                     # Lazy pg.Pool + Drizzle ORM instance
│   │   ├── repository.ts                # PostgreSQL / local JSON workspace repository (incl. split & review)
│   │   └── schema.ts                    # Tables: users, pipelines, rustfs_configs, scrape_runs, dataset_items
│   ├── server/
│   │   ├── auth.ts                      # scrypt password hashing & HMAC Bearer session verification
│   │   ├── colabTemplate.ts             # Dynamic Python & Jupyter Notebook CUDA pipeline exporter
│   │   ├── localPythonWorker.ts         # Persistent stdio process manager & terminate() for sam_worker.py
│   │   ├── localSearxng.ts              # Auto-hosted local SearXNG sandbox launcher & JSON query helper
│   │   ├── rustfs.ts                    # AWS SDK v3 S3Client integration for RustFS uploads & cleanup
│   │   ├── scraper.ts                   # Multi-source crawl, watermark filter, Sharp/OpenCV, augment, split & SAM gate
│   │   └── ssrf.ts                      # Outbound URL validation & private IP/metadata SSRF protection
│   ├── types/
│   │   └── scrapedia.ts                 # Shared TypeScript interfaces for 13 nodes, edges & datasets
│   ├── App.tsx                          # Main Scrapedia workspace shell & SSE execution client
│   ├── index.css                        # Tailwind CSS v4 styles, dot-grid & flow animations
│   └── main.tsx                         # React DOM entry point
├── .data/                               # Runtime workspace fallback DB & packaged export ZIPs (.data/exports/)
├── requirements-gpu.txt                 # Python CUDA GPU dependencies for Colab & Linux GPU hosts
├── Scrapedia_Colab_Runtime.ipynb        # Turnkey Colab notebook (Node 22 + CUDA SAM 3.1 + Local SearXNG + Ngrok)
├── server.ts                            # Express API + SSE pipeline engine + Vite middleware / static prod server
├── index.html                           # HTML entry point & typography imports
├── metadata.json                        # App identity & capabilities
├── package.json                         # Dependencies & build scripts
├── tsconfig.json                        # TypeScript compiler configuration
├── vite.config.ts                       # Vite bundler configuration
└── .env.example                         # Environment variable template
```

---

## System Architecture

```mermaid
flowchart LR
    UI["Scrapedia React Studio<br/>(4-Step Wizard + Flow Canvas + Gallery)"] -->|Bearer Auth + SSE| API["Express API Server<br/>(server.ts)"]

    subgraph Engine["Pipeline Execution Engine"]
        S["1. Image Search<br/>(Local SearXNG / Web / Seed / Drive)"] --> E["2. Extract & Fetch<br/>(SSRF Guard + SHA-256 Dedup)"]
        E --> W["3. Watermark Filter<br/>(Domain Blocklist + Overlay Scan)"]
        W --> P["4. OpenCV Preprocess<br/>(Resize / Letterbox / Blur)"]
        P --> G["5. SAM 3.1 Detect & Quality Gate<br/>(sam3.1_multiplex.pt + HF_TOKEN)"]
        G -->|Borderline| AL["6. Active Learning Gate<br/>(Gemini Verify or Review Queue)"]
        G -->|Passed| AUG["7. Data Augmentation<br/>(Flip / Jitter / Rot + BBox Remap)"]
        G -->|Yield < Target| L["Loop Strategy<br/>(Adaptive Query Expansion)"]
        L --> S
        AUG --> Y["8. YOLO/COCO + Train/Val/Test Split<br/>(data.yaml)"]
    end

    API --> Engine
    API <-->|Drizzle ORM| PG[("PostgreSQL / Local Store<br/>Users · Pipelines · Runs · Items")]
    Y -->|S3 PutObject| RFS[("RustFS S3 Storage<br/>train/ · val/ · test/ · exports/")]
    Y --> ARC["9. Archive / Export Packager<br/>(.zip · Hugging Face · Roboflow · Webhook)"]
    UI -->|Export .ipynb / .py| COLAB["Google Colab T4/A100<br/>(PyTorch CUDA + SAM 3.1 + OpenCV)"]
    COLAB -->|S3 PutObject| RFS
```

### Key API Endpoints
- `POST /api/pipeline/execute` — Validates flow topology (`resolveGraphAndStageFlags`) and streams live `started`, `stage`, `metrics`, `log`, `item`, `archive`, `stopped`, `done`, and `error` SSE events.
- `POST /api/pipeline/stop` — Aborts an active SSE execution for the authenticated user and terminates `python/sam_worker.py`.
- `PATCH /api/dataset-items/:id` — Updates an Active Learning `'review'` item to `'passed'` (including optional on-demand RustFS upload) or `'rejected'`.
- `GET /api/runs/:runId/export.zip` — Streams the packaged `.data/exports/run_<runId>.zip` archive after ownership and path-confinement checks.
- `GET /api/monitoring/overview` — Returns live host CPU/RAM/disk telemetry, CUDA GPU & Local SearXNG health, active/recent pipeline runs, and searchable server event logs.
- `GET /api/rustfs/browse` & `GET /api/rustfs/object` — Lists all dataset images, labels, YAML, and export archives in RustFS grouped by project and proxies authenticated S3 image previews.
- `POST /api/sam/hf-status` & `POST /api/searxng/test` — Live diagnostics for `HF_TOKEN` gated SAM 3 / 3.1 repo access and local/remote SearXNG JSON API reachability.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons | 4-Step Wizard, dot-grid flow canvas, node inspector, gallery curation |
| **Backend** | Node.js 22, Express 4, Server-Sent Events (SSE), `jszip`, `sharp` | Pipeline orchestration, image processing, augmentation, ZIP packaging |
| **Database & ORM** | PostgreSQL, Drizzle ORM (`drizzle-orm/node-postgres`), Drizzle Kit | Relational schema, parameterized queries, schema migrations |
| **Object Storage** | RustFS (`@aws-sdk/client-s3`, `boto3` in Colab) | S3-compatible split dataset (`train/val/test`), `data.yaml` & `.zip` storage |
| **Computer Vision** | SAM 3.1 (`sam3.1_multiplex.pt` CUDA FP16), OpenCV (`cv2`), Sharp, Gemini Vision | Object segmentation, bounding boxes, watermark/blur/dedup gating |
| **Security** | Node `crypto` (`scrypt`, `timingSafeEqual`, `aes-256-gcm`), SSRF DNS/IP Guard | Salted password auth, encrypted storage credentials, non-persisted runtime secrets |

---

## How to Build

### 1. Prerequisites
- **Node.js** `>= 22` (required for native TypeScript stripping on `node server.ts`)
- **Python** `>= 3.10` with `requirements-gpu.txt` (when running Local Python SAM 3.1 GPU Worker)
- **PostgreSQL** `>= 15` (optional in local preview; falls back to `.data/` store when unset)
- **RustFS** instance (optional during local UI testing; required for S3 dataset uploads)

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Key variables in `.env`:
```env
# PostgreSQL (Drizzle ORM — dedicated `scrapedia` schema)
PGHOST="localhost"
PGPORT="5432"
PGUSER="postgres"
PGPASSWORD="your_postgres_password"
PGDATABASE="scrapedia"

# Auth & Credential Encryption
SESSION_SECRET="replace-with-long-random-hex-secret"
CREDENTIAL_ENCRYPTION_KEY="replace-with-32-char-encryption-key"

# Mandatory for SAM 3.1 (sam3.1_multiplex.pt) & HF Hub Push
HF_TOKEN="hf_your_huggingface_read_or_write_token"
SCRAPEDIA_PYTHON_BIN="python3"

# Optional Local or Remote SearXNG JSON Metasearch Endpoint
SEARXNG_URL="http://127.0.0.1:8888"

# Optional Gemini Vision Secondary Verifier / AI Help
GEMINI_API_KEY=""

# Optional Default RustFS Endpoint & Roboflow Push Key
RUSTFS_ENDPOINT="http://localhost:9000"
RUSTFS_BUCKET="scrapedia-datasets"
ROBOFLOW_API_KEY=""
```

### 3. Install Dependencies & Push `scrapedia` Database Schema
```bash
npm install
npm run db:push
```

### 4. Run in Development & Build for Production
```bash
# Start full-stack Express + Vite dev server on port 3000
npm run dev

# Type-check & build production frontend bundle (dist/)
npm run lint
npm run build
```

---

## How to Deploy

### Option A: Node.js + Managed PostgreSQL + RustFS
1. Provision a **PostgreSQL** database and a **RustFS** S3-compatible bucket.
2. Set environment variables (`HF_TOKEN`, `SESSION_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, `PG*`, `RUSTFS_*`) on your host.
3. Push the Drizzle schema and build the client bundle:
   ```bash
   npm ci
   npm run db:push
   npm run build
   ```
4. Start the production server on port `3000`:
   ```bash
   NODE_ENV=production npm start
   ```

### Option B: Docker / Self-Hosted Container
```dockerfile
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
EXPOSE 3000
ENV NODE_ENV=production
CMD ["npm", "start"]
```

### Option C: Full-Stack Runtime on Google Colab
Upload `Scrapedia_Colab_Runtime.ipynb` to [Google Colab](https://colab.research.google.com/) (**Runtime → Change runtime type → T4 / L4 / A100 GPU**) and run the cells sequentially to install Node.js 22 + `requirements-gpu.txt` + Local SearXNG, upload your `.env` (with `HF_TOKEN` for `facebook/sam3.1`), build `dist/`, and launch the entire Scrapedia web app over Ngrok with direct local Python GPU execution (`python/sam_worker.py`), live Resource Monitoring, and cross-project RustFS browsing.
