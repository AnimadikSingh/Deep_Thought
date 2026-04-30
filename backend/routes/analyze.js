/**
 * analyze.js — Route handler for transcript analysis
 * POST /api/analyze  — run full AI analysis
 * GET  /api/health   — check Ollama connectivity
 * GET  /api/samples  — return sample transcripts for testing
 * GET  /api/rubric   — return rubric data for frontend reference
 */

const express = require('express');
const router = express.Router();
const { analyzeTranscript, checkOllamaHealth, DEFAULT_MODEL } = require('../services/ollamaService');
const sampleTranscripts = require('../data/sample-transcripts.json');
const rubricData = require('../data/rubric.json');

// ─── POST /api/analyze ──────────────────────────────────────────────────────
router.post('/analyze', async (req, res) => {
  const { transcript, fellowContext, model } = req.body;

  if (!transcript || typeof transcript !== 'string') {
    return res.status(400).json({
      error: 'Missing or invalid "transcript" field in request body.'
    });
  }

  if (transcript.trim().length < 50) {
    return res.status(400).json({
      error: 'Transcript is too short. Please paste a real supervisor transcript (at least 50 characters).'
    });
  }

  console.log(`[${new Date().toISOString()}] Analyzing transcript (${transcript.length} chars) with model: ${model || DEFAULT_MODEL}`);

  try {
    const result = await analyzeTranscript(transcript, fellowContext || null, model);
    return res.json({ success: true, result });
  } catch (err) {
    console.error('Analysis error:', err.message);
    return res.status(500).json({
      error: err.message || 'Analysis failed. Check that Ollama is running.'
    });
  }
});

// ─── GET /api/health ────────────────────────────────────────────────────────
router.get('/health', async (req, res) => {
  const ollamaStatus = await checkOllamaHealth();
  return res.json({
    api: 'ok',
    ollama: ollamaStatus.healthy ? 'connected' : 'disconnected',
    availableModels: ollamaStatus.models,
    defaultModel: DEFAULT_MODEL,
    timestamp: new Date().toISOString()
  });
});

// ─── GET /api/samples ───────────────────────────────────────────────────────
router.get('/samples', (req, res) => {
  // Return transcripts with just enough metadata for the UI (not the scoring notes — intern should form own view first)
  const sanitized = sampleTranscripts.transcripts.map(t => ({
    id: t.id,
    fellowName: t.fellow.name,
    company: t.company.name,
    supervisorRole: t.supervisor.role,
    tenure: t.fellow.tenure,
    transcript: t.transcript,
    expectedScoreRange: t.expectedScoreRange  // Include for validation purposes
  }));
  return res.json({ samples: sanitized });
});

// ─── GET /api/rubric ────────────────────────────────────────────────────────
router.get('/rubric', (req, res) => {
  return res.json(rubricData);
});

module.exports = router;
