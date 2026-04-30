# Trinethra — Supervisor Feedback Analyzer

> **DeepThought · Trinethra Module**  
> An AI-assisted tool that helps psychology interns analyze supervisor feedback transcripts faster — from 45 minutes to ~10 minutes per transcript.

---

## What It Does

Trinethra takes a supervisor transcript, sends it to a local LLM via Ollama, and returns:

1. **Extracted Evidence** — verbatim quotes tagged by signal (positive/negative/neutral) and layer (Layer 1 execution vs Layer 2 systems building)
2. **Rubric Score (1–10)** — with justification, confidence level, and supervisor bias warnings
3. **KPI Mapping** — which of the 8 DeepThought KPIs the Fellow's work connects to
4. **Gap Analysis** — which assessment dimensions (execution, systems building, KPI impact, change management) the transcript didn't cover
5. **Follow-up Questions** — 3–5 targeted questions for the intern's next call

The intern reviews, edits (via override slider), and finalizes — the AI suggests, the human decides.

---

## Architecture

```
trinethra/
├── backend/              # Node.js + Express API server
│   ├── server.js         # Entry point (port 3001)
│   ├── routes/
│   │   └── analyze.js    # REST endpoints: /api/analyze, /api/health, /api/samples
│   ├── services/
│   │   └── ollamaService.js  # Prompt builder + Ollama caller + JSON parser
│   └── data/
│       ├── rubric.json         # 1–10 rubric with signals
│       └── sample-transcripts.json  # 3 test transcripts
└── frontend/             # Vanilla HTML/CSS/JS (served by Express)
    ├── index.html
    ├── style.css
    └── app.js
```

**Data flow:**  
`Browser → POST /api/analyze → ollamaService.js → Ollama (port 11434) → JSON parse → response → Browser renders`

The backend also serves the frontend as static files, so there's only one port to open.

---

## Setup Instructions

### Prerequisites
- Node.js 18+ (check: `node -v`)
- Ollama installed from [ollama.com](https://ollama.com)

### 1. Install Ollama & pull a model
```bash
# After installing Ollama, pull the model
ollama pull llama3.2

# Verify it works
ollama run llama3.2 "Say hello"
```

### 2. Start Ollama (if not running)
```bash
ollama serve
```
Ollama should be running at `http://localhost:11434`.

### 3. Install backend dependencies
```bash
cd backend
npm install
```

### 4. Start the server
```bash
node server.js
```

### 5. Open the app
Go to **http://localhost:3001** in your browser.

You should see the Trinethra interface with a green "Ollama connected" badge in the top right.

### 6. Test with a sample transcript
Click **Load Sample ▾** and select any of the 3 test transcripts, then click **Run Analysis**.

---

## Model Used

**`llama3.2`** (3B parameters, Meta).

Chosen because:
- Runs on 8GB RAM laptops without GPU — accessible for most development machines
- Fast enough for a 10-minute intern workflow (typically 15–40 seconds per analysis)
- Follows structured JSON instructions reliably compared to smaller models
- Can be swapped in the UI dropdown for `mistral`, `phi3`, or any other installed model

---

## Design Challenges Tackled

### Challenge 1: One Prompt or Many?
**Decision: Single consolidated prompt.**

Rationale: The primary constraint here is time — an intern workflow needs to stay under 10 minutes. Multiple chained prompts (one for evidence, one for scoring, one for gaps) would add latency and coordination complexity. Instead, I compensated with a very detailed prompt that includes the full rubric, explicit Layer 1 vs Layer 2 distinction, bias warning instructions, and a strict JSON schema. This produces consistent output in one pass.

### Challenge 2: Structured Output Reliability
**Decision: Multi-layer JSON extraction with partial-result fallback.**

The parser tries 3 approaches before giving up:
1. Direct `JSON.parse()` — works ~70% of the time
2. Strip markdown code fences (` ```json ``` `) — catches most LLM formatting habits
3. Regex extraction of first `{...}` block — catches preamble/postamble text

If all three fail, the raw model output is preserved and shown in the UI so the intern still gets something rather than a blank error screen.

### Challenge 4: Showing Uncertainty
**Decision: Explicit draft framing + override slider.**

The UI prominently labels the analysis as "AI Draft" before the user runs the analysis. The score card includes a confidence level and a slider that lets the intern override the score with their own judgment. Bias warnings are surfaced as a dedicated section, not buried in justification text.

### Challenge 5: Gap Detection
**Decision: Embed dimension definitions in the prompt and instruct the model to check all four.**

The prompt explicitly lists all 4 assessment dimensions and instructs the LLM to flag each one it finds no evidence for. To reduce hallucination, the instructions say "do not invent or assume" and ask for severity levels (critical/moderate/minor) to help the intern prioritize.

---

## What I'd Improve With More Time

1. **Side-by-side transcript view** — clicking a quote in the Evidence section should highlight the corresponding sentence in the original transcript (Challenge 3). Currently quotes are shown in isolation.
2. **PDF/audio export** — let the intern export the final reviewed assessment as a PDF report.
3. **Multi-turn refinement** — a text field where the intern can tell the AI "re-score with more weight on systems building" and get an updated draft without re-running the full analysis.
4. **Assessment history** — persist analyses in a local SQLite DB so the intern can compare a Fellow's score across multiple supervisor calls over time.
5. **Streaming output** — use Ollama's streaming API to show the analysis appearing word-by-word, making the wait feel shorter.

---

## API Reference

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/analyze` | POST | Run analysis on a transcript |
| `/api/health` | GET | Check Ollama connectivity |
| `/api/samples` | GET | Get sample transcripts |
| `/api/rubric` | GET | Get rubric data |

### POST /api/analyze
```json
{
  "transcript": "Full supervisor transcript text...",
  "fellowContext": {
    "name": "Karthik Narayanan",
    "tenure": "4 months",
    "placement": "Improve production planning"
  },
  "model": "llama3.2"
}
```
