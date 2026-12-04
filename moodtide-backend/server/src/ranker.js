// Pure-JS Learned ML Ranker Inference (task A89):
// Loads Logistic Regression coefficients exported by eval/train_ranker.py (models/ranker_v1.json)
// so Node.js runs < 2ms ML inference on free hosting with zero external model server.
// Falls back cleanly to weighted sum if the model file is absent or unreadable.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODEL_PATH = path.resolve(__dirname, '../models/ranker_v1.json');

let cachedModel = undefined;

export function loadRankerModel(filePath = MODEL_PATH) {
  if (filePath === MODEL_PATH && cachedModel !== undefined) return cachedModel;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw.bias !== 'number' || typeof raw.weights !== 'object') return null;
    if (filePath === MODEL_PATH) cachedModel = raw;
    return raw;
  } catch {
    if (filePath === MODEL_PATH) cachedModel = null;
    return null;
  }
}

export function sigmoid(z) {
  const clamped = Math.max(-20, Math.min(20, z));
  return 1 / (1 + Math.exp(-clamped));
}

/**
 * Pure Logistic Regression inference on the 8 Next Song Brain features.
 * Returns predicted completion probability in (0, 1).
 */
export function scoreLearned(features, model) {
  if (!model) return null;
  let z = Number(model.bias || 0);
  for (const [k, w] of Object.entries(model.weights || {})) {
    const x = Number(features[k] ?? 0);
    const mean = Number(model.means?.[k] ?? 0);
    const std = Number(model.stds?.[k] || 1);
    z += Number(w) * ((x - mean) / (std > 1e-6 ? std : 1));
  }
  return +sigmoid(z).toFixed(4);
}

/** Deterministic A/B assignment between 'brain_v1_weighted' and 'ranker_v1'. */
export function pickRankerCohort(userId, modelAvailable = true) {
  if (!modelAvailable) return 'brain_v1_weighted';
  const n = parseInt(sha256(`ranker-cohort:${userId}`).slice(0, 8), 16);
  return n % 2 === 0 ? 'brain_v1_weighted' : 'ranker_v1';
}
