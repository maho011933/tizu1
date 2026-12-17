import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';

dotenv.config();

// ========================================================
// 1. セキュアな API キー管理 & バリデーション
// ========================================================

/**
 * 環境変数から API キーを検証・サニタイズして取得
 */
function getValidatedApiKey(): string | null {
  const rawKey = process.env.GEMINI_API_KEY;
  if (!rawKey) return null;
  const trimmed = rawKey.trim();

  // プレースホルダーや不正な値の除外
  const invalidPlaceholders = [
    'your_gemini_api_key_here',
    'todo',
    'example',
    'xxx',
    'undefined',
    'null'
  ];
  if (invalidPlaceholders.includes(trimmed.toLowerCase())) {
    return null;
  }

  // 最小文字数チェック（通常のGoogle APIキーは39文字前後）
  if (trimmed.length < 10) {
    return null;
  }

  return trimmed;
}

/**
 * ログ出力用: APIキーの機密部分をマスクする（情報漏洩防止）
 */
function maskApiKey(key: string | null): string {
  if (!key) return '(未設定)';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

const validatedApiKey = getValidatedApiKey();
const isApiKeyConfigured = Boolean(validatedApiKey);

// Google GenAI クライアント初期化
const ai = isApiKeyConfigured ? new GoogleGenAI({ apiKey: validatedApiKey! }) : null;

// モデル定義（プライマリ & クォータ超過時のフォールバック先）
const PRIMARY_MODEL = 'gemini-2.5-flash';
const FALLBACK_MODEL = 'gemini-2.5-flash-lite';

/**
 * APIキー設定状態・稼働ステータス取得
 */
export function getGeminiStatus() {
  return {
    configured: isApiKeyConfigured,
    primaryModel: PRIMARY_MODEL,
    fallbackModel: FALLBACK_MODEL,
    maskedApiKey: maskApiKey(validatedApiKey),
    mode: isApiKeyConfigured ? 'live' : 'smart-fallback',
    features: {
      exponentialBackoff: true,
      modelFallbackCascade: true,
      smartHeuristicFallback: true,
      inMemoryCache: true
    }
  };
}

// ========================================================
// 2. インメモリ キャッシュ機構（API消費削減・レート制限対策）
// ========================================================

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class SimpleTtlCache {
  private cache = new Map<string, CacheEntry<any>>();

  get<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number = 10 * 60 * 1000): void {
    // 100件以上の場合は古いものをクリーンアップ
    if (this.cache.size > 200) {
      const now = Date.now();
      for (const [k, v] of this.cache.entries()) {
        if (now > v.expiresAt) this.cache.delete(k);
      }
    }
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlMs
    });
  }
}

const memoryCache = new SimpleTtlCache();

// ========================================================
// 3. レジリエンス（再試行・バックオフ・フォールバック）ユーティリティ
// ========================================================

/**
 * 指定ミリ秒スリープ
 */
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * エラーがレート制限 (429 / Quota) または一時的障害 (503 / 500) か判定
 */
function isTransientOrQuotaError(error: any): boolean {
  if (!error) return false;
  const errorMsg = String(error.message || error.statusText || error);
  const status = error.status || error.statusCode || error.httpStatus;
  
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    errorMsg.includes('429') ||
    errorMsg.includes('RESOURCE_EXHAUSTED') ||
    errorMsg.includes('quota') ||
    errorMsg.includes('Rate limit') ||
    errorMsg.includes('overloaded') ||
    errorMsg.includes('fetch failed')
  );
}

/**
 * 安全な JSON パース（Markdownの ```json ... ``` も自動除去）
 */
function safeExtractJson<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  try {
    let clean = rawText.trim();
    if (clean.startsWith('```json')) {
      clean = clean.replace(/^```json\s*/, '').replace(/```\s*$/, '');
    } else if (clean.startsWith('```')) {
      clean = clean.replace(/^```\s*/, '').replace(/```\s*$/, '');
    }
    return JSON.parse(clean) as T;
  } catch (err) {
    // 正規表現で最初の JSON オブジェクトを探す
    const match = rawText.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * 指数バックオフ付き Gemini API 実行ラッパー
 */
async function generateWithRetryAndFallback(params: {
  contents: any[];
  schema?: any;
  temperature?: number;
  maxRetries?: number;
}): Promise<string | null> {
  if (!ai) return null;

  const { contents, schema, temperature = 0.3, maxRetries = 2 } = params;
  const modelsToTry = [PRIMARY_MODEL, FALLBACK_MODEL];

  for (const model of modelsToTry) {
    let delay = 800; // 初回待機 800ms
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            responseMimeType: 'application/json',
            ...(schema ? { responseSchema: schema } : {}),
            temperature,
          }
        });

        if (response && response.text) {
          return response.text;
        }
      } catch (error: any) {
        const isQuotaOrTransient = isTransientOrQuotaError(error);
        console.warn(
          `[GeminiService] Model ${model} Attempt ${attempt + 1}/${maxRetries + 1} failed:`,
          error?.message || error
        );

        if (attempt < maxRetries && isQuotaOrTransient) {
          // ジッター（ランダム要素）を加えた指数バックオフ
          const jitter = Math.floor(Math.random() * 300);
          await sleep(delay + jitter);
          delay *= 2; // 800ms -> 1600ms
        } else {
          // このモデルでの試行終了、次のモデル（FALLBACK_MODEL）へ移行
          break;
        }
      }
    }
  }

  // 全モデル・リトライ失敗
  return null;
}

// ========================================================
// 4. スマート・ヒューリスティック フォールバック エンジン
// （完全オフライン・API制限時でも高精度な解析結果を生成）
// ========================================================

interface HeuristicResult {
  category: 'Traffic' | 'Crime' | 'Disaster' | 'Lighting' | 'Other';
  categoryJapanese: string;
  dangerLevel: number;
  suggestedDescription: string;
  forKidsSummary: string;
  keywords: string[];
  reason: string;
}

function heuristicAnalyzeHazard(text: string): HeuristicResult {
  const lower = (text || '').toLowerCase();

  // 1. Crime (不審者・防犯)
  const crimeKeywords = ['不審者', '知らない人', '声かけ', 'つきまとい', '変な人', '男', '待ち伏せ', '痴漢', '後をつけられた', '怖い人'];
  const matchedCrime = crimeKeywords.filter(k => lower.includes(k.toLowerCase()));
  if (matchedCrime.length > 0) {
    const isUrgent = lower.includes('つきまとい') || lower.includes('後') || lower.includes('声かけ') || lower.includes('触');
    return {
      category: 'Crime',
      categoryJapanese: 'ふしんしゃ・ぼうはん 👮',
      dangerLevel: isUrgent ? 5 : 4,
      suggestedDescription: text.trim() || '不審者の目撃情報があります。通行時は周囲に十分警戒してください。',
      forKidsSummary: 'しらない ひとに こえをかけられても ついていかないで、すぐに おとなに おしえよう！',
      keywords: matchedCrime.length > 0 ? matchedCrime : ['不審者情報', '防犯注意'],
      reason: '防犯・不審者に関連するキーワードが検出されたため、高危険度として判定しました（自動フォールバック）。'
    };
  }

  // 2. Lighting (暗い道・街灯)
  const lightingKeywords = ['暗い', '街灯', 'まっくら', '電灯', '消えてる', 'つかない', '夜道', '薄暗い'];
  const matchedLighting = lightingKeywords.filter(k => lower.includes(k.toLowerCase()));
  if (matchedLighting.length > 0) {
    return {
      category: 'Lighting',
      categoryJapanese: 'くらみち・でんき 💡',
      dangerLevel: 3,
      suggestedDescription: text.trim() || '街灯が暗く、夜間の視界が悪い道路です。反射材等の着用を推奨します。',
      forKidsSummary: 'よるは まっくらで あぶないよ。ひとりであるかず、あかるい みちを とおろう！',
      keywords: matchedLighting.length > 0 ? matchedLighting : ['街灯不点灯', '暗い夜道'],
      reason: '街灯切れや夜間の暗道に関するキーワードが検出されたため判定しました（自動フォールバック）。'
    };
  }

  // 3. Disaster (自然災害・段差・急坂・ブロック塀)
  const disasterKeywords = ['崖', 'がけ', '崩れ', '冠水', '水没', '水たまり', '陥没', '穴', 'ブロック塀', '倒れそう', '段差', '急坂', '階段', '地震', '火事'];
  const matchedDisaster = disasterKeywords.filter(k => lower.includes(k.toLowerCase()));
  if (matchedDisaster.length > 0) {
    const isUrgent = lower.includes('陥没') || lower.includes('崩れ') || lower.includes('倒れそう');
    return {
      category: 'Disaster',
      categoryJapanese: 'じしん・かじ・きけん ⚠️',
      dangerLevel: isUrgent ? 4 : 3,
      suggestedDescription: text.trim() || '道路の破損や自然災害による危険箇所があります。足元に注意してください。',
      forKidsSummary: 'あしもとが あぶないよ！ はしらないで、ゆっくり きをつけて あるこうね。',
      keywords: matchedDisaster.length > 0 ? matchedDisaster : ['足元注意', '道路破損'],
      reason: '路面破損や地形・災害要因のキーワードが検出されたため判定しました（自動フォールバック）。'
    };
  }

  // 4. Traffic (交通・車・工事)
  const trafficKeywords = ['車', 'くるま', 'トラック', 'スピード', '信号', '交差点', '横断歩道', '歩道', '工事', '事故', '自転車', '飛び出し', '見通し'];
  const matchedTraffic = trafficKeywords.filter(k => lower.includes(k.toLowerCase()));
  if (matchedTraffic.length > 0) {
    const isUrgent = lower.includes('事故') || lower.includes('スピード') || lower.includes('飛び出し');
    return {
      category: 'Traffic',
      categoryJapanese: 'くるま・こうつう 🚗',
      dangerLevel: isUrgent ? 4 : 3,
      suggestedDescription: text.trim() || '交通量が多いか工事中のため、車両の往来に十分注意が必要です。',
      forKidsSummary: 'くるまや バイクが たくさん とおるよ。みぎ ひだりを よくみて わたろうね！',
      keywords: matchedTraffic.length > 0 ? matchedTraffic : ['交通安全', '車両注意'],
      reason: '車両・歩道・交通関連のキーワードが検出されたため判定しました（自動フォールバック）。'
    };
  }

  // 5. Other (その他)
  return {
    category: 'Other',
    categoryJapanese: 'そのほか 🎒',
    dangerLevel: 2,
    suggestedDescription: text.trim() || '注意が必要な場所です。周辺に気を配りながら通行してください。',
    forKidsSummary: 'あぶない ばしょが あるよ。まわりを よく みて あるこうね！',
    keywords: ['注意喚起', '地域安全'],
    reason: '一般の注意箇所として安全情報を構成しました（自動フォールバック）。'
  };
}

// ========================================================
// 5. 型定義 & スキーマ定義
// ========================================================

export interface SafetyAdviceResult {
  forKids: string;
  forAdults: string;
  actionPoints?: string[];
  isMock: boolean;
  fallbackReason?: 'rate_limit' | 'no_api_key' | 'error' | 'none';
}

export interface AssistInputResult {
  suggestedType: 'Traffic' | 'Crime' | 'Disaster' | 'Lighting' | 'Other' | string;
  categoryJapanese: string;
  dangerLevel: number;
  suggestedDescription: string;
  forKidsSummary: string;
  detectedHazardsFromImage?: string[];
  keywords: string[];
  reason: string;
  isMock: boolean;
  fallbackReason?: 'rate_limit' | 'no_api_key' | 'error' | 'none';
}

export interface AreaSummaryResult {
  summaryTitle: string;
  forKidsSummary: string;
  forAdultsSummary: string;
  keyPoints: string[];
  isMock: boolean;
  fallbackReason?: 'rate_limit' | 'no_api_key' | 'error' | 'none';
}

// 構造化出力スキーマ: 投稿アシスト
const hazardAssistSchema = {
  type: Type.OBJECT,
  properties: {
    category: {
      type: Type.STRING,
      enum: ['Traffic', 'Crime', 'Disaster', 'Lighting', 'Other'],
      description: '最も適切なハザードカテゴリ',
    },
    categoryJapanese: {
      type: Type.STRING,
      description: 'カテゴリの日本語表記',
    },
    dangerLevel: {
      type: Type.INTEGER,
      description: '危険度レベル（1:軽微 〜 5:極めて危険）',
    },
    suggestedDescription: {
      type: Type.STRING,
      description: '整理・要約した分かりやすい状況説明文（50〜100文字）',
    },
    forKidsSummary: {
      type: Type.STRING,
      description: '子供向けのアドバイス（ひらがな中心、30〜60文字）',
    },
    keywords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '主要な危険キーワード（2〜4個）',
    },
    detectedHazardsFromImage: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '画像から検出された具体的な危険要素',
    },
    reason: {
      type: Type.STRING,
      description: '判定理由（30〜80文字）',
    },
  },
  required: ['category', 'categoryJapanese', 'dangerLevel', 'suggestedDescription', 'forKidsSummary', 'keywords', 'reason'],
};

// 構造化出力スキーマ: 安全アドバイス
const safetyAdviceSchema = {
  type: Type.OBJECT,
  properties: {
    forKids: {
      type: Type.STRING,
      description: '子供向けのひらがな中心の詳しい安全アドバイス（なぜ気をつけるのか・どう行動するかを100〜180文字程度で具体的に）',
    },
    forAdults: {
      type: Type.STRING,
      description: '保護者・地域大人向けの具体的な注意点・見守り対策（100〜200文字程度）',
    },
    actionPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'この場所の報告内容に合わせた具体的な行動ポイント3つ（ひらがな多めで各20〜45文字）',
    },
  },
  required: ['forKids', 'forAdults', 'actionPoints'],
};

/**
 * 説明文から場所名や要点を短く抽出する（フォールバック時の個別化用）
 */
function extractSpotLabel(description: string): string {
  const firstLine = (description || '')
    .split(/\r?\n/)[0]
    .replace(/^【[^】]+】\s*/, '')
    .trim();
  if (!firstLine) return 'このばしょ';
  return firstLine.length > 32 ? `${firstLine.slice(0, 32)}…` : firstLine;
}

/**
 * API未設定・制限時でも投稿内容・カテゴリ・危険度に応じた詳しい個別アドバイスを生成する
 */
function buildDetailedFallbackAdvice(
  description: string,
  type: string,
  dangerLevel: number = 3,
  fallbackReason: 'no_api_key' | 'rate_limit' = 'no_api_key'
): SafetyAdviceResult {
  const text = `${type} ${description}`;
  const lower = text.toLowerCase();
  const spot = extractSpotLabel(description);
  const levelNoteKids =
    dangerLevel >= 4
      ? 'とくに きけんが たかい ばしょなので、ひとりでは ちかづかず おとなの ひとと いっしょに とおろうね。'
      : dangerLevel <= 2
      ? 'ふだんから まわりを よく みて おちついて とおれば あんしんだよ。'
      : 'とおる ときは まわりを よく かくにんして きをつけて すすもうね。';

  // 1. 避難所 (Shelter)
  if (type === 'Shelter' || /避難場所|避難所|ひなんじょ/.test(description)) {
    return {
      forKids: `「${spot}」は じしんや おおあめの ときに にげる あんぜんな ばしょだよ。おうちの ひとと いっしょに、うちから ここまでの あんぜんな みちを いちど あるいて たしかめておこう！`,
      forAdults: `指定避難場所「${spot}」の情報です。災害時に安全に避難できるよう、平時のうちに通学路・自宅からの避難経路や、浸水・土砂災害を避けた迂回ルートをご家族で確認しておくことをおすすめします。`,
      actionPoints: [
        'おうちの ひとと ここまで にげる みちを かくにんしよう',
        'あめや じしんの ときは あわてず あしもとに きをつけて むかおう',
        'みず・ライト・ぼうさいずきん など もちだしぶくろを じゅんびしよう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 2. AED設置場所
  if (type === 'AED' || /\bAED\b|aed|自動体外式除細動器/.test(description)) {
    return {
      forKids: `「${spot}」には たおれた ひとの いのちを たすける「AED（えーいーでぃー）」があるよ。もし まえで ひとが たおれていたら、すぐ ちかくの おとなを よんで「119ばん」と「AED」を たのもうね！`,
      forAdults: `AED設置場所「${spot}」の情報です。施設の開館時間や具体的な設置フロア・入口からの動線を事前に把握しておくと、緊急時の救命対応（119番通報・胸骨圧迫・AED装着）を迅速に行えます。`,
      actionPoints: [
        'たおれた ひとを みたら すぐに おおきな こえで おとなを よぶ',
        '「119ばんに でんわして！」と まわりの ひとに たのむ',
        'たてもので どこに AED が おいてあるか おぼえておこう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 3. 交番・警察署・こども110番の家・安心スポット
  if (
    type === 'ChildSafety' ||
    /交番|警察署|おまわりさん|こども110番|安心スポット|あんしんスポット/.test(description)
  ) {
    return {
      forKids: `「${spot}」は こまったときや こわいおもいを したときに たすけを もとめられる あんぜんな ばしょだよ。しらない ひとに こえをかけられたら、すぐ ここに かけこんで いまの ことを おしえよう！`,
      forAdults: `地域の安全拠点「${spot}」の情報です。お子様が通学路や遊び場からの駆け込み先として迷わず利用できるよう、目印や開所時間・インターホンの位置などを一緒に確認しておくと安心です。`,
      actionPoints: [
        'こわい ことが あったら ためらわずに ここへ にげこもう',
        'だれに なにを されたか おちついて おとなに つたえよう',
        'つうがくろの どこに あるか ちずで おぼえておこう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 4. 洪水・浸水・河川 (Disasterサブ)
  if (/洪水|浸水|川|増水|氾濫|冠水|水没/.test(description)) {
    return {
      forKids: `「${spot}」は おおあめや たいふうの ときに みずが あふれて ふかくなる おそれがある ばしょだよ。あめが つよい ひは かわや みぞに ぜったい ちかづかず、たかい ばしょへ にげよう。${levelNoteKids}`,
      forAdults: `水害・浸水リスクのある「${spot}」です。大雨・台風時は側溝や用水路の境界が見えなくなり転落の危険が高まります。気象警報発令時は通行を避け、早期に高台や指定避難場所へ避難してください。`,
      actionPoints: [
        'おおあめの ひは かわや ようすいろの ちかくを とおらない',
        'みずが たまっている みちは あなが あって きけんなので うかいする',
        'おうちの ひとと どこの ひなんじょへ にげるか きめておこう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 5. 土砂災害・がけ崩れ・ブロック塀・路面破損 (Disasterサブ)
  if (/土砂|崖|がけ|山くずれ|山際|崩れ|陥没|穴|ブロック塀|倒れそう|段差|急坂|階段/.test(description)) {
    return {
      forKids: `「${spot}」は おおあめや じしんの あとに つちや いしが くずれたり、あしもとが あぶなくなったり しやすい ばしょだよ。がけや ブロックべいの そばで あそばず、とおるときは あしもとと うえを よく みて あるこうね。${levelNoteKids}`,
      forAdults: `地形・構造物による危険箇所「${spot}」です。長雨後や地震直後は地盤の緩みや老朽ブロック塀の倒壊リスクが高まります。異音・湧水の濁り・ひび割れが見られた場合は直ちに離れ、自治体へ通報してください。`,
      actionPoints: [
        'おおあめや じしんの あとは がけや ブロックべいに ちかづかない',
        'はしると つまずきやすいので ゆっくり あしもとを みて あるこう',
        'へんな おとや みずのにごりを みたら すぐ はなれて おとなに しらせる'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 6. 防犯・不審者 (Crime)
  if (type === 'Crime' || /不審者|知らない人|声かけ|つきまとい|変な人|痴漢|後をつけ|怖い人/.test(description)) {
    return {
      forKids: `「${spot}」の ちかくでは しらない ひとへの ちゅういが ひつようだよ。「いかのおすし」（ついていかない・のらない・おおごえをだす・すぐ逃げる・しらせる）を まもって、ひとりにならないように しようね。${levelNoteKids}`,
      forAdults: `防犯上の注意喚起「${spot}」です。人通りの少ない時間帯の一人歩きを避け、防犯ブザーの点検や「こども110番の家」・交番の位置確認を行い、可能であれば保護者同伴や複数人での登下校をご検討ください。`,
      actionPoints: [
        'ぼうはんブザーを すぐ おせる ばしょに つけておこう',
        'しらない ひとに すすめられても ぜったいに ついていかない',
        'こわいと おもったら おおごえを だして すぐ あかるい ほうへ にげよう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 7. 暗い道・街灯 (Lighting)
  if (type === 'Lighting' || /暗い|街灯|まっくら|電灯|消えてる|つかない|夜道|薄暗い|dark|light/.test(lower)) {
    return {
      forKids: `「${spot}」は ゆうがたや よるになると とても くらくなって、くるまや まわりが みえにくくなる みちだよ。くらい ときは ひとりで とおらず、あかるい みちを えらんだり はんしゃざいを つけたり しようね。${levelNoteKids}`,
      forAdults: `視認性が低下する夜間・薄暮時の注意箇所「${spot}」です。ドライバーから歩行者が非常に見えにくいため、反射材・LEDライトの携行を徹底し、日没後は街灯の多い明るいルートへ迂回してください。`,
      actionPoints: [
        'ランドセルや くつに ひかる「はんしゃざい」を つけよう',
        'ゆうがた・よるは なるべく あかるく ひとどおりの おおい みちを とおろう',
        'くらくなる まえに おうちに かえるよう じかんを きめよう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 8. 交通・車・交差点・バイパス・工事 (Traffic)
  if (
    type === 'Traffic' ||
    /車|くるま|トラック|スピード|信号|交差点|横断歩道|歩道|工事|事故|自転車|飛び出し|見通し|バイパス|国道|traffic|road/.test(
      lower
    )
  ) {
    const isIntersection = /交差点|信号|横断歩道|バイパス|国道|トラック/.test(description);
    return {
      forKids: isIntersection
        ? `「${spot}」は おおきい トラックや スピードの はやい くるまが たくさん とおる ところだよ。しんごうが あおに なっても すぐ とびださず、くるまが とまったのを みてから みぎ・ひだり・みぎを かくにんして わたろう！${levelNoteKids}`
        : `「${spot}」は みちが せまかったり くるまが はやく はしっていたりして あぶない ところだよ。みちの はしを いちれつで あるいて、まがりかどでは かならず いったん とまって くるまが こないか たしかめようね。${levelNoteKids}`,
      forAdults: isIntersection
        ? `幹線道路・交差点の危険箇所「${spot}」です。大型車の左折時の内輪差や死角による巻き込み事故を防ぐため、横断待ちの際は車道から2〜3歩下がって待機し、運転手とアイコンタクトを取ってから横断するようご指導ください。`
        : `交通上の注意箇所「${spot}」です。路肩が狭い・見通しが悪い区間では車両の死角に入りやすいため、お子様には路側帯の内側を一列で歩行させ、交差点・曲がり角での一時停止を習慣づけてください。`,
      actionPoints: isIntersection
        ? [
            'しんごうまちの ときは しゃどうから 2〜3ぽ さがって まとう',
            'あおしんごうでも くるまが ぜんぶ とまってから わたりはじめよう',
            'トラックが まがるときは うちがわに まきこまれないよう はなれよう'
          ]
        : [
            'とびだしは ぜったいせず、みぎ・ひだり・みぎを しっかり みよう',
            'せまい みちでは ともだちと ひろがらず、いちれつで はしを あるこう',
            'うんてんしゅさんに みえるよう てを あげて わたろう'
          ],
      isMock: true,
      fallbackReason
    };
  }

  // 9. その他の災害 (Disaster fallback)
  if (type === 'Disaster') {
    return {
      forKids: `「${spot}」は しぜんさいがいや あしもとの きけんに ちゅういが ひつような ばしょだよ。てんきが わるい ひや じしんの あとは とくに きをつけて、あぶない とおもったら おとなに すぐ しらせよう。${levelNoteKids}`,
      forAdults: `災害・危険箇所「${spot}」です。天候悪化時や地震発生後は周辺の状況が急変する恐れがあるため、迂回ルートの確保と最新情報の確認をお願いします。`,
      actionPoints: [
        'あめや かぜが つよい ひは むりに ちかづかない',
        'きけんな ものを みつけたら さわらず おとなに おしえる',
        'まわりの あんぜんな にげばしょを おぼえておこう'
      ],
      isMock: true,
      fallbackReason
    };
  }

  // 10. その他 (Other)
  return {
    forKids: `「${spot}」について ちゅういの おしらせが とどいているよ。とおる ときは まえや よこを よく みて、きになる ことが あったら ひとりでは がまんせず おうちの ひとや せんせいに おしえようね。${levelNoteKids}`,
    forAdults: `地域の注意箇所「${spot}」です。現地の状況（${description || '報告内容'}）を踏まえ、通行時は周囲の安全確認とお子様への声かけ・見守りをお願いします。`,
    actionPoints: [
      'とおる ときは まわりを よく みて おちついて あるこう',
      'あぶないと かんじたら べつの あんぜんな みちを えらぼう',
      'あたらしい きけんを みつけたら おとなに おしえてあげよう'
    ],
    isMock: true,
    fallbackReason
  };
}

// ========================================================
// 6. 公開 API メソッド
// ========================================================

/**
 * 危険場所の情報から、子供向け・保護者向けの詳しい個別アドバイスを生成する
 */
export async function generateSafetyAdvice(
  description: string,
  type: string,
  dangerLevel: number = 3
): Promise<SafetyAdviceResult> {
  const normalizedLevel = Math.min(Math.max(Math.round(dangerLevel || 3), 1), 5);
  const cacheKey = `advice_v2_${type}_${normalizedLevel}_${description}`;
  const cached = memoryCache.get<SafetyAdviceResult>(cacheKey);
  if (cached) return cached;

  if (!isApiKeyConfigured || !ai) {
    const result = buildDetailedFallbackAdvice(description, type, normalizedLevel, 'no_api_key');
    memoryCache.set(cacheKey, result);
    return result;
  }

  const prompt = `
あなたは子供たちの安全を守る地域安全キャラクター「あんぜん博士」です。
以下のスポットの報告内容・カテゴリ・危険度レベルをすべて具体的に読み取り、**その場所ならではの詳しい個別アドバイス**を作成してください。
どの場所にも当てはまるような一般的な一言だけではなく、「何が・なぜ危ないのか（またはどんな安全施設なのか）」と「具体的にどう行動すべきか」を分かりやすく説明してください。

1. **子供向けアドバイス (forKids)**:
   - ひらがな中心（漢字は小学1〜2年生で習うごく簡単なものだけにするか、ふりがな感覚で分かりやすく）
   - 優しい口調（例: 「〜だよ！」「〜にきをつけてね！」）
   - 場所名や状況に触れつつ、なぜ気をつけるのか＋どう行動するかを **100〜180文字程度** で詳しく説明
   - 避難所・AED・交番・こども110番の家の場合は「危険な場所」ではなく「助けてくれる・逃げる安全な場所」として、いざというときの使い方を説明

2. **保護者・地域大人向けアドバイス (forAdults)**:
   - 具体的な見守りポイント、避けるべき時間帯や状況、備えや緊急時の対応を **100〜200文字程度** で詳しく説明

3. **行動ポイント (actionPoints)**:
   - この場所の報告内容に特化した具体的な行動ポイント3つ（ひらがな中心、各20〜45文字）

【スポット情報】
- カテゴリ: ${type}
- 危険度レベル: Lv.${normalizedLevel} (1:低 〜 5:極めて危険)
- 詳しい説明: ${description}
`;

  const rawJson = await generateWithRetryAndFallback({
    contents: [prompt],
    schema: safetyAdviceSchema,
    temperature: 0.4
  });

  if (rawJson) {
    const parsed = safeExtractJson<{ forKids: string; forAdults: string; actionPoints?: string[] }>(rawJson);
    if (parsed && parsed.forKids && parsed.forAdults) {
      const result: SafetyAdviceResult = {
        forKids: parsed.forKids,
        forAdults: parsed.forAdults,
        actionPoints: Array.isArray(parsed.actionPoints) ? parsed.actionPoints.slice(0, 4) : undefined,
        isMock: false,
        fallbackReason: 'none'
      };
      memoryCache.set(cacheKey, result);
      return result;
    }
  }

  // API 制限・エラー時のスマートフォールバック
  const fallbackResult = buildDetailedFallbackAdvice(description, type, normalizedLevel, 'rate_limit');
  memoryCache.set(cacheKey, fallbackResult, 2 * 60 * 1000); // 制限時は2分間キャッシュ
  return fallbackResult;
}

/**
 * ユーザーの簡易・曖昧な入力テキスト（および添付画像）から
 * 「カテゴリ」「危険度(1〜5)」「状況要約」「キーワード」「子供向けアドバイス」を高精度抽出する
 */
export async function assistHazardInput(
  userText: string,
  imagePath?: string
): Promise<AssistInputResult> {
  // APIキー未設定時はスマートヒューリスティックを即返却
  if (!isApiKeyConfigured || !ai) {
    const heuristic = heuristicAnalyzeHazard(userText);
    return {
      suggestedType: heuristic.category,
      categoryJapanese: heuristic.categoryJapanese,
      dangerLevel: heuristic.dangerLevel,
      suggestedDescription: heuristic.suggestedDescription,
      forKidsSummary: heuristic.forKidsSummary,
      keywords: heuristic.keywords,
      reason: heuristic.reason,
      isMock: true,
      fallbackReason: 'no_api_key'
    };
  }

  try {
    const contents: any[] = [];

    let promptText = `
あなたは地域安全マップの投稿解析アシスタントです。
ユーザーから寄せられた曖昧・断片的な投稿テキスト${imagePath ? 'および添付写真' : ''}を分析し、
正確な「カテゴリ」「危険度レベル」「状況要約」「子供向けアドバイス」「キーワード」「判定理由」をJSON形式で抽出してください。

【利用可能なカテゴリ】
- "Traffic" : くるま・こうつう（車・バイクのスピード超過、見通しの悪い交差点、歩道なし、道路工事、事故多発）
- "Crime" : ふしんしゃ・ぼうはん（不審者、声かけ、つきまとい、痴漢、のぞき、危険な集まり）
- "Lighting" : くらみち・でんき（街灯切れ、極端に暗い夜道、死角が多い路地）
- "Disaster" : じしん・かじ・きけん（崖崩れ、冠水、倒木、道路の陥没、壊れかけたブロック塀、急な坂・階段）
- "Other" : そのほか（スズメバチ・カラス・野良犬、悪臭、ゴミの散乱など）

【危険度判定基準 (dangerLevel: 1〜5)】
- レベル 5 (極めて危険): 直ちに生命や身体に重大な危険がある
- レベル 4 (危険): 事故や被害のリスクが高い
- レベル 3 (注意): 日常的に注意が必要
- レベル 2 (やや注意): 軽微な危険
- レベル 1 (低危険度): 念のための情報共有

【分析対象のユーザー入力】
テキスト: "${userText || '（テキスト入力なし・写真から状況を判定してください）'}"
`;

    if (imagePath && fs.existsSync(imagePath)) {
      try {
        const imageBuffer = fs.readFileSync(imagePath);
        const base64Image = imageBuffer.toString('base64');
        const ext = imagePath.toLowerCase();
        const mimeType = ext.endsWith('.png') ? 'image/png' : ext.endsWith('.webp') ? 'image/webp' : 'image/jpeg';

        contents.push({
          inlineData: {
            data: base64Image,
            mimeType: mimeType
          }
        });
        promptText += '\n※添付写真も視覚的に精査し、道路状況、工事用具、照明設備、障害物などの危険要素を detectedHazardsFromImage に抽出し、カテゴリと危険度判定に反映してください。';
      } catch (err) {
        console.warn('[GeminiService] Image load warning:', err);
      }
    }

    contents.push(promptText);

    const rawJson = await generateWithRetryAndFallback({
      contents,
      schema: hazardAssistSchema,
      temperature: 0.2
    });

    if (rawJson) {
      const parsed = safeExtractJson<any>(rawJson);
      if (parsed && parsed.category) {
        return {
          suggestedType: parsed.category || 'Other',
          categoryJapanese: parsed.categoryJapanese || 'そのほか',
          dangerLevel: typeof parsed.dangerLevel === 'number' ? Math.min(Math.max(parsed.dangerLevel, 1), 5) : 3,
          suggestedDescription: parsed.suggestedDescription || userText || '危険な場所があります。',
          forKidsSummary: parsed.forKidsSummary || 'きをつけて とおってね！',
          detectedHazardsFromImage: parsed.detectedHazardsFromImage || [],
          keywords: Array.isArray(parsed.keywords) ? parsed.keywords : [],
          reason: parsed.reason || 'Gemini AI判定に基づく状況解析です。',
          isMock: false,
          fallbackReason: 'none'
        };
      }
    }
  } catch (error) {
    console.error('[GeminiService] Assist Input Pipeline Error:', error);
  }

  // 障害・レート制限時のフォールバック
  const heuristic = heuristicAnalyzeHazard(userText);
  return {
    suggestedType: heuristic.category,
    categoryJapanese: heuristic.categoryJapanese,
    dangerLevel: heuristic.dangerLevel,
    suggestedDescription: heuristic.suggestedDescription,
    forKidsSummary: heuristic.forKidsSummary,
    keywords: heuristic.keywords,
    reason: `${heuristic.reason}（AI制限時の自動解析）`,
    isMock: true,
    fallbackReason: 'rate_limit'
  };
}

/**
 * 周辺の複数の危険情報を集約し、エリア全体の安全サマリーを生成する
 */
export async function generateAreaSummary(
  hazards: Array<{ type: string; description: string; lat?: number; lng?: number }>
): Promise<AreaSummaryResult> {
  const cacheKey = `summary_${hazards.length}_${hazards.map(h => h.type).sort().join('_')}`;
  const cached = memoryCache.get<AreaSummaryResult>(cacheKey);
  if (cached) return cached;

  if (!isApiKeyConfigured || !ai || hazards.length === 0) {
    const result: AreaSummaryResult = {
      summaryTitle: '地域あんぜんサマリー',
      forKidsSummary: 'みんなで あんぜんに きをつけて あるこうね！',
      forAdultsSummary: '周辺には複数の注意箇所があります。登下校時や夜間の見守りをお願いします。',
      keyPoints: ['交通量の多い場所に注意', '暗い道は保護者と一緒に歩く', '防犯ブザーを身につける'],
      isMock: true,
      fallbackReason: isApiKeyConfigured ? 'none' : 'no_api_key'
    };
    memoryCache.set(cacheKey, result);
    return result;
  }

  const hazardListText = hazards
    .slice(0, 12)
    .map((h, i) => `${i + 1}. [${h.type}] ${h.description}`)
    .join('\n');

  const prompt = `
地域安全アドバイザーとして、以下の近隣危険情報をまとめ、地域全体の安全ガイドラインを作成してください。

【周辺の危険情報一覧】
${hazardListText}
`;

  const areaSummarySchema = {
    type: Type.OBJECT,
    properties: {
      summaryTitle: { type: Type.STRING, description: 'エリアの全体傾向を表す親しみやすいタイトル' },
      forKidsSummary: { type: Type.STRING, description: '子供向けのひらがなまとめメッセージ（50文字前後）' },
      forAdultsSummary: { type: Type.STRING, description: '保護者・地域大人向けの具体的な注意点（80〜120文字）' },
      keyPoints: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '特に注意すべきポイント（2〜3箇条）'
      }
    },
    required: ['summaryTitle', 'forKidsSummary', 'forAdultsSummary', 'keyPoints']
  };

  const rawJson = await generateWithRetryAndFallback({
    contents: [prompt],
    schema: areaSummarySchema,
    temperature: 0.3
  });

  if (rawJson) {
    const parsed = safeExtractJson<any>(rawJson);
    if (parsed && parsed.summaryTitle) {
      const result: AreaSummaryResult = {
        summaryTitle: parsed.summaryTitle,
        forKidsSummary: parsed.forKidsSummary || 'みんなで あんぜんに あるこう！',
        forAdultsSummary: parsed.forAdultsSummary || '周辺の危険箇所に留意してください。',
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : ['交通安全の徹底', '夜間の見守り'],
        isMock: false,
        fallbackReason: 'none'
      };
      memoryCache.set(cacheKey, result, 15 * 60 * 1000); // 15分キャッシュ
      return result;
    }
  }

  // フォールバック
  const fallback: AreaSummaryResult = {
    summaryTitle: '地域あんぜんサマリー（注意喚起）',
    forKidsSummary: 'まわりを よく みて、あぶない ところには ちかづかないように しようね！',
    forAdultsSummary: '周辺エリアに危険報告があります。通学路等の安全確認と見守りをお願いします。',
    keyPoints: ['通学路の安全確認', '見通しの悪い交差点での一時停止', '暗い道の迂回'],
    isMock: true,
    fallbackReason: 'rate_limit'
  };
  memoryCache.set(cacheKey, fallback, 3 * 60 * 1000);
  return fallback;
}

/**
 * あんぜん博士とのQ&Aチャット
 */
export async function askSafetyQuestion(
  question: string,
  contextHazards?: any[]
): Promise<{ answerForKids: string; answerForAdults: string; isMock: boolean; fallbackReason?: string }> {
  const cacheKey = `chat_${question.trim().toLowerCase()}`;
  const cached = memoryCache.get<any>(cacheKey);
  if (cached) return cached;

  if (!isApiKeyConfigured || !ai) {
    const result = {
      answerForKids: 'みぎ ひだりを よくみて、あぶない ところには ちかづかないように しようね！ 🎒',
      answerForAdults: '交通ルールと防犯マナーを守り、お子様と一緒に安全な通学ルートをご確認ください。',
      isMock: true,
      fallbackReason: 'no_api_key'
    };
    memoryCache.set(cacheKey, result);
    return result;
  }

  const contextText = contextHazards && contextHazards.length > 0
    ? `\n【近くの危険箇所情報】\n` + contextHazards.slice(0, 5).map(h => `- [${h.type}] ${h.description}`).join('\n')
    : '';

  const prompt = `
あなたは子供たちの安全を守る「あんぜん博士」です。
ユーザーからの質問に対して、子供向け回答と保護者向け回答を作成してください。
${contextText}

質問: "${question}"
`;

  const chatSchema = {
    type: Type.OBJECT,
    properties: {
      answerForKids: { type: Type.STRING, description: 'ひらがな多め・親切で分かりやすい子供向け回答（50〜80文字）' },
      answerForAdults: { type: Type.STRING, description: '保護者・地域のおとな向けの具体的アドバイス（80〜120文字）' }
    },
    required: ['answerForKids', 'answerForAdults']
  };

  const rawJson = await generateWithRetryAndFallback({
    contents: [prompt],
    schema: chatSchema,
    temperature: 0.4
  });

  if (rawJson) {
    const parsed = safeExtractJson<any>(rawJson);
    if (parsed && parsed.answerForKids && parsed.answerForAdults) {
      const result = {
        answerForKids: parsed.answerForKids,
        answerForAdults: parsed.answerForAdults,
        isMock: false,
        fallbackReason: 'none'
      };
      memoryCache.set(cacheKey, result, 10 * 60 * 1000);
      return result;
    }
  }

  // フォールバック
  const fallback = {
    answerForKids: 'あぶない ところには ちかづかないで、大人のひとと いっしょに あるこうね！ 🎒',
    answerForAdults: '安全第一で行動いただくようお願いします。危険を感じたら速やかに大人や警察・110番へ相談してください。',
    isMock: true,
    fallbackReason: 'rate_limit'
  };
  memoryCache.set(cacheKey, fallback, 2 * 60 * 1000);
  return fallback;
}

