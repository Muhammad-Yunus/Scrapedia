<div align="center">

# Scrapedia

**Visual Flow-Based Object Detection Dataset Scraper, OpenCV Preprocessor & SAM 3.1 CUDA Quality Gate**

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

</div>

---

**Scrapedia** automates end-to-end object detection dataset curation through a visual node-based pipeline editor. Query hundreds of images across public sources, filter blurry or duplicate frames with OpenCV, verify real object presence and bounding-box coverage using **SAM 3.1 (CUDA)**, loop adaptive search strategies until your target sample count is reached, and stream verified crops plus **YOLO / COCO** annotations directly into **RustFS** object storage.

---

## Screenshots

### Visual Flow Canvas & Docked Execution Console
Design multi-stage scraping, preprocessing, quality gating, looping, and storage workflows on an interactive dot-grid canvas with a live docked terminal console.

![Scrapedia Visual Flow Canvas](docs/scrapedia-canvas.png)

### Dataset Projects & Version Management
Organize isolated dataset projects with per-project crawl strategies, target counts, version branching (`v1`, `v2`, ...), structured RustFS prefixes, and quick-start templates.

![Scrapedia Dataset Projects](docs/scrapedia-projects.png)

### Node Parameter & SAM 3.1 CUDA Inspector
Click any node to configure OpenCV resize/blur gates, SAM 3.1 Hiera backbone thresholds, adaptive loop strategies, or a remote Google Colab CUDA worker URL.

![Scrapedia SAM 3.1 Inspector](docs/scrapedia-inspector.png)

### One-Click Google Colab CUDA Export
Export your configured visual flow into a ready-to-run `.py` script or `.ipynb` Google Colab notebook powered by PyTorch CUDA FP16, OpenCV, SAM 3.1, and `boto3` for RustFS.

![Scrapedia Google Colab CUDA Export](docs/scrapedia-colab-export.png)

---

## Project Structure

```text
scrapedia/
├── docs/                                # Documentation screenshots & visual assets
│   ├── scrapedia-canvas.png
│   ├── scrapedia-projects.png
│   ├── scrapedia-inspector.png
│   └── scrapedia-colab-export.png
├── drizzle/                             # Generated Drizzle Kit SQL migrations (on db:push / generate)
├── src/
│   ├── assets/
│   │   └── images/                      # App UI media assets
│   ├── components/
│   │   ├── AuthModal.tsx                # Username & password login / registration modal
│   │   ├── ColabModal.tsx               # Google Colab CUDA .py & .ipynb generator modal
│   │   ├── DatasetGalleryModal.tsx      # Verified & rejected image inspector with bbox overlay
│   │   ├── FlowCanvas.tsx               # Interactive dot-grid canvas, nodes, SVG edges & controls
│   │   ├── PipelinesTemplatesModal.tsx  # Preset flow strategies & saved user pipelines
│   │   ├── RightDrawer.tsx              # Module catalog, node parameter inspector & AI Help
│   │   └── RustfsModal.tsx              # RustFS S3-compatible endpoint & bucket manager
│   ├── data/
│   │   └── defaultPipeline.ts           # Default Scrapedia node graph, catalog & presets
│   ├── db/
│   │   ├── drizzle.config.ts            # Drizzle Kit PostgreSQL configuration
│   │   ├── index.ts                     # Lazy pg.Pool + Drizzle ORM instance
│   │   ├── repository.ts                # Unified PostgreSQL / fallback workspace repository
│   │   └── schema.ts                    # Relational tables: users, pipelines, rustfs_configs, runs, items
│   ├── server/
│   │   ├── auth.ts                      # scrypt password hashing & HMAC Bearer session verification
│   │   ├── colabTemplate.ts             # Dynamic Python & Jupyter Notebook CUDA pipeline exporter
│   │   ├── rustfs.ts                    # AWS SDK v3 S3Client integration for RustFS uploads
│   │   ├── scraper.ts                   # Multi-source image search, download, blur & SAM/Vision gate
│   │   └── ssrf.ts                      # Outbound URL validation & private IP/metadata protection
│   ├── types/
│   │   └── scrapedia.ts                 # Shared TypeScript interfaces for nodes, edges & datasets
│   ├── App.tsx                          # Main Scrapedia workspace shell & SSE execution client
│   ├── index.css                        # Tailwind CSS v4 styles, dot-grid & flow animations
│   └── main.tsx                         # React DOM entry point
├── python/
│   └── sam_worker.py                    # Direct stdio CUDA / MPS worker for SAM 3.1 / SAM 3 / SAM 2.1
├── requirements-gpu.txt                 # Python CUDA GPU dependencies for Colab & Linux GPU hosts
├── Scrapedia_Colab_Runtime.ipynb        # Turnkey Colab notebook (install, .env upload, build, run)
├── server.ts                            # Express API + Vite dev middleware / static prod server
├── index.html                           # HTML entry point & typography imports
├── package.json                         # Dependencies & build scripts
├── tsconfig.json                        # TypeScript compiler configuration
├── vite.config.ts                       # Vite bundler configuration
└── .env.example                         # Environment variable template
```

---

## System Architecture

```mermaid
flowchart LR
    UI["Scrapedia React Studio<br/>(Flow Canvas + Inspector)"] -->|Bearer Auth + SSE| API["Express API Server<br/>(server.ts)"]

    subgraph Engine["Pipeline Execution Engine"]
        S["1. Image Search<br/>(Wikimedia / Openverse)"] --> E["2. Extract & Fetch<br/>(SSRF Guard + SHA-256 Dedup)"]
        E --> P["3. OpenCV Preprocess<br/>(Resize / Letterbox / Blur)"]
        P --> G["4. SAM 3.1 Detect & Gate<br/>(Colab CUDA Worker or Vision Gate)"]
        G -->|Yield < Target| L["5. Loop Strategy<br/>(Query Expansion)"]
        L --> S
        G -->|Verified| Y["6. YOLO / COCO Pack"]
    end

    API --> Engine
    API <-->|Drizzle ORM| PG[("PostgreSQL<br/>Users · Pipelines · Runs · Items")]
    Y -->|S3 PutObject| RFS[("RustFS Object Storage<br/>Images + Labels")]
    UI -->|Export .ipynb / .py| COLAB["Google Colab T4/A100<br/>(PyTorch CUDA + SAM 3.1 + OpenCV)"]
    COLAB -->|S3 PutObject| RFS
```

### Core Data Flow
1. **Authentication & Persistence (`PostgreSQL` + `Drizzle ORM`)**:
   - Users register and authenticate via `username` and `password` (`crypto.scryptSync` salted hashing + HMAC-SHA256 session tokens).
   - Pipelines, encrypted RustFS credentials (`AES-256-GCM`), run metrics, and verified/rejected dataset items are persisted in PostgreSQL via Drizzle ORM (`src/db/schema.ts`), with an automatic local workspace store fallback if PostgreSQL env vars are omitted during preview.
2. **Real-Time Scraping & Adaptive Loop (`SSE`)**:
   - `POST /api/pipeline/execute` streams live stage transitions, metrics, console logs, and evaluated dataset items to the Flow Canvas via Server-Sent Events (`text/event-stream`).
   - When verified yield is below the configured target count, the **Loop Strategy** node expands search queries across industrial/outdoor/multi-angle variations and paginates upstream sources.
3. **CUDA Quality Gating (`OpenCV` + `SAM 3.1` on Google Colab)**:
   - Environments without local CUDA GPUs can either connect a remote Google Colab FastAPI tunnel URL directly inside the **SAM 3.1 Detect** node, or click **Export Google Colab CUDA Script** to download a self-contained `.ipynb` notebook that executes OpenCV Laplacian blur filtering, `torch.autocast` FP16 SAM 3.1 segmentation, and RustFS S3 uploads on Colab T4/A100 GPUs.
4. **Object Storage (`RustFS`)**:
   - Uses `@aws-sdk/client-s3` (`forcePathStyle: true`) to stream verified cropped images (`images/*.jpg`) and normalized bounding-box annotations (`labels/*.txt`) directly to your RustFS bucket.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons | Interactive dot-grid flow canvas, inspector drawer, dataset gallery |
| **Backend** | Node.js 22, Express 4, Server-Sent Events (SSE) | Pipeline orchestration, SSRF-safe scraping, auth & Colab codegen |
| **Database & ORM** | PostgreSQL, Drizzle ORM (`drizzle-orm/node-postgres`), Drizzle Kit | Relational schema, parameterized queries, schema migrations |
| **Object Storage** | RustFS (`@aws-sdk/client-s3`, `boto3` in Colab) | S3-compatible high-throughput dataset & label storage |
| **Computer Vision** | SAM 3.1 (CUDA FP16), OpenCV (`cv2`), Gemini Vision fallback | Object segmentation, bounding boxes, blur & deduplication gating |
| **Security** | Node `crypto` (`scrypt`, `timingSafeEqual`, `aes-256-gcm`) | Salted password hashing, encrypted storage secrets, SSRF URL filtering |

---

## How to Build

### 1. Prerequisites
- **Node.js** `>= 20` (Node `22+` recommended)
- **PostgreSQL** `>= 15` (for persistent database storage)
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

# Optional Vision Quality Gate Fallback (when Colab GPU worker is disconnected)
GEMINI_API_KEY=""

# Optional Default RustFS Endpoint
RUSTFS_ENDPOINT="http://localhost:9000"
RUSTFS_BUCKET="scrapedia-datasets"
```

### 3. Install Dependencies & Push `scrapedia` Database Schema
All relational tables (`users`, `rustfs_configs`, `pipelines`, `scrape_runs`, `dataset_items`) live inside the dedicated `scrapedia` PostgreSQL schema:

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
2. Set all environment variables from `.env.example` in your hosting platform (Cloud Run, Fly.io, Railway, or VPS).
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

### Option C: Full-Stack Runtime or CUDA Batch Execution on Google Colab
1. **Full-Stack Colab Runtime**: Upload `Scrapedia_Colab_Runtime.ipynb` to [Google Colab](https://colab.research.google.com/) (**Runtime → Change runtime type → T4 / L4 / A100 GPU**) and run the cells sequentially to install Node.js 22 + `requirements-gpu.txt` + Local SearXNG, upload your `.env` file via the interactive upload form, build `dist/`, and launch Scrapedia over Ngrok with direct local Python GPU execution (`python/sam_worker.py`).
2. **Standalone Pipeline Export**: Alternatively, click **Colab Script** inside Scrapedia to export a project-specific `.py` or `.ipynb` batch script that verifies datasets with SAM 3.1 / 2.1 CUDA and pushes directly to RustFS.

### Git Housekeeping Note
If `public/assets/aistudio/` was previously committed to your remote repository before being added to `.gitignore`, untrack it from git without deleting local files:
```bash
git rm -r --cached public/assets/aistudio
git commit -m "chore: untrack public/assets/aistudio and ignore via .gitignore"
```
