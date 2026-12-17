import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  getGeminiStatus,
  generateSafetyAdvice,
  assistHazardInput,
  generateAreaSummary,
  askSafetyQuestion
} from '../services/geminiService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = Router();

// アップロード先ディレクトリの絶対パス解決と存在確認
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// 画像アップロード設定（入力アシスト機能用: セキュアなパス解決・容量制限・拡張子検証）
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = `ai_assist_${Date.now()}-${Math.random().toString(36).substring(2, 8)}${ext}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
  fileFilter: (_req, file, cb) => {
    const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPG, PNG, GIF, and WEBP images are allowed.'));
    }
  }
});

/**
 * GET /api/ai/status
 * Gemini APIの動作ステータス（実APIキー動作中かモック動作中か）を取得
 */
router.get('/status', (req: Request, res: Response) => {
  try {
    const status = getGeminiStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: 'ステータスの取得に失敗しました' });
  }
});

/**
 * POST /api/ai/advice
 * 個別の危険情報に対するAI安全アドバイス（子供向け/保護者向け）の生成
 * Body: { description: string, type: string, dangerLevel?: number }
 */
router.post('/advice', async (req: Request, res: Response) => {
  const { description, type, dangerLevel } = req.body;
  if (!description || !type) {
    return res.status(400).json({ error: 'description と type は必須項目です。' });
  }

  const parsedLevel =
    typeof dangerLevel === 'number' && Number.isFinite(dangerLevel)
      ? Math.min(Math.max(Math.round(dangerLevel), 1), 5)
      : undefined;

  try {
    const result = await generateSafetyAdvice(description, type, parsedLevel);
    res.json({
      ...result,
      advice: result.forKids // フロントエンドとの後方互換性
    });
  } catch (error) {
    res.status(500).json({ error: 'AIアドバイスの生成処理に失敗しました。' });
  }
});

/**
 * POST /api/ai/assist
 * 新規危険投稿の自動分類・詳細補完・画像認識（マルチモーダル）
 * Form-Data: text (string), image (file)
 */
router.post('/assist', upload.single('image'), async (req: Request, res: Response) => {
  const text = req.body.text || req.body.description || '';
  const imagePath = req.file ? req.file.path : undefined;

  try {
    const result = await assistHazardInput(text, imagePath);
    res.json({
      ...result,
      type: result.suggestedType // フロントエンドの後方互換性
    });
  } catch (error) {
    res.status(500).json({ error: '入力アシスト・AI解析処理に失敗しました。' });
  }
});

/**
 * POST /api/ai/analyze-hazard
 * 投稿フォーム用の簡易自動判定エンドポイント
 * Body: { description: string } または { text: string }
 */
router.post('/analyze-hazard', async (req: Request, res: Response) => {
  const text = req.body.description || req.body.text || '';
  if (!text.trim()) {
    return res.status(400).json({ error: 'description または text を指定してください。' });
  }

  try {
    const result = await assistHazardInput(text);
    res.json({
      ...result,
      type: result.suggestedType // フロントエンドとの整合性
    });
  } catch (error) {
    res.status(500).json({ error: 'AI自動判定処理に失敗しました。' });
  }
});

/**
 * POST /api/ai/summary
 * 指定されたエリア内の複数危険情報からエリア全体の安全サマリーを生成
 * Body: { hazards: Array<{ type: string, description: string }> }
 */
router.post('/summary', async (req: Request, res: Response) => {
  const { hazards } = req.body;
  if (!Array.isArray(hazards)) {
    return res.status(400).json({ error: 'hazards 配列は必須項目です。' });
  }

  try {
    const summary = await generateAreaSummary(hazards);
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: 'エリアサマリーの生成に失敗しました。' });
  }
});

/**
 * POST /api/ai/chat
 * あんぜん博士に対する質問応答（Q&A機能）
 * Body: { question: string, contextHazards?: Array<any> }
 */
router.post('/chat', async (req: Request, res: Response) => {
  const { question, contextHazards } = req.body;
  if (!question) {
    return res.status(400).json({ error: 'question は必須項目です。' });
  }

  try {
    const answer = await askSafetyQuestion(question, contextHazards);
    res.json(answer);
  } catch (error) {
    res.status(500).json({ error: 'Q&A処理に失敗しました。' });
  }
});

export default router;
