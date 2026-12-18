import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TEST_DATA_FILE = path.join(__dirname, 'test_hazards.json');
const TEST_FEEDBACK_FILE = path.join(__dirname, 'test_feedback.json');

// テスト用データファイルを環境変数に設定
process.env.HAZARDS_DATA_FILE = TEST_DATA_FILE;
process.env.FEEDBACK_DATA_FILE = TEST_FEEDBACK_FILE;
process.env.NODE_ENV = 'test';

// 動的インポートで環境変数を反映
const { app } = await import('../server.js');

describe('Backend Hazard API Endpoints (バックエンドAPIテスト)', () => {
  const initialHazards = [
    {
      id: 1,
      lat: 35.6895,
      lng: 139.6917,
      type: 'Traffic',
      description: '見通しの悪い交差点',
      imageUrl: null,
      comments: [
        { id: 1001, text: '注意します', createdAt: '2026-08-31T00:00:00.000Z' }
      ]
    },
    {
      id: 2,
      lat: 35.6900,
      lng: 139.6920,
      type: 'Lighting',
      description: '街灯が消えている',
      imageUrl: null,
      comments: []
    }
  ];

  beforeEach(() => {
    fs.writeFileSync(TEST_DATA_FILE, JSON.stringify(initialHazards, null, 2), 'utf8');
    fs.writeFileSync(TEST_FEEDBACK_FILE, JSON.stringify([], null, 2), 'utf8');
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DATA_FILE)) {
      fs.unlinkSync(TEST_DATA_FILE);
    }
    if (fs.existsSync(TEST_FEEDBACK_FILE)) {
      fs.unlinkSync(TEST_FEEDBACK_FILE);
    }
  });

  describe('GET /api/hazards', () => {
    it('登録されているハザード一覧を正常に取得できること', async () => {
      const res = await request(app).get('/api/hazards');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(2);
      expect(res.body[0].description).toBe('見通しの悪い交差点');
    });
  });

  describe('POST /api/hazards', () => {
    it('新しいハザードを正常に作成でき、IDが自動付番されること', async () => {
      const newHazardData = {
        lat: '35.6950',
        lng: '139.6980',
        type: 'Crime',
        description: '不審者目撃情報あり'
      };

      const res = await request(app)
        .post('/api/hazards')
        .field('lat', newHazardData.lat)
        .field('lng', newHazardData.lng)
        .field('type', newHazardData.type)
        .field('description', newHazardData.description);

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('id');
      expect(res.body.id).toBe(3); // 既存最大ID 2 の次
      expect(res.body.lat).toBe(35.6950);
      expect(res.body.lng).toBe(139.6980);
      expect(res.body.type).toBe('Crime');
      expect(res.body.description).toBe('不審者目撃情報あり');
      expect(res.body.comments).toEqual([]);

      // ファイルに書き込まれたことを検証
      const fileData = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf8'));
      expect(fileData.length).toBe(3);
    });

    it('指定した危険度 level (2 や 5) を保存でき、範囲外は 1〜5 に補正されること', async () => {
      const resLv2 = await request(app)
        .post('/api/hazards')
        .field('lat', '35.6910')
        .field('lng', '139.6930')
        .field('type', 'Lighting')
        .field('description', '少し暗い道')
        .field('level', '2');

      expect(resLv2.status).toBe(201);
      expect(resLv2.body.level).toBe(2);

      const resLv5 = await request(app)
        .post('/api/hazards')
        .field('lat', '35.6920')
        .field('lng', '139.6940')
        .field('type', 'Crime')
        .field('description', 'とても危険な場所')
        .field('level', '5');

      expect(resLv5.status).toBe(201);
      expect(resLv5.body.level).toBe(5);

      const resClamped = await request(app)
        .post('/api/hazards')
        .field('lat', '35.6930')
        .field('lng', '139.6950')
        .field('type', 'Traffic')
        .field('description', '範囲外の危険度テスト')
        .field('level', '99');

      expect(resClamped.status).toBe(201);
      expect(resClamped.body.level).toBe(5);
    });
  });

  describe('POST /api/hazards/:id/comments', () => {
    it('指定したハザードにコメントを正常に追加できること', async () => {
      const res = await request(app)
        .post('/api/hazards/1/comments')
        .send({ text: 'パトロールを強化しました' });

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('id');
      expect(res.body.text).toBe('パトロールを強化しました');
      expect(res.body).toHaveProperty('createdAt');

      // データファイル内のコメントが増えていることを確認
      const fileData = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf8'));
      const target = fileData.find((h: { id: number; comments: { id: number; text: string; createdAt: string }[] }) => h.id === 1);
      expect(target.comments.length).toBe(2);
    });

    it('コメント本文が空の場合は 400 エラーを返すこと', async () => {
      const res = await request(app)
        .post('/api/hazards/1/comments')
        .send({ text: '' });

      expect(res.status).toBe(400);
      expect(res.text).toBe('Comment text is required');
    });

    it('存在しないハザードIDの場合は 404 エラーを返すこと', async () => {
      const res = await request(app)
        .post('/api/hazards/9999/comments')
        .send({ text: 'テストコメント' });

      expect(res.status).toBe(404);
      expect(res.text).toBe('Hazard not found');
    });
  });

  describe('PUT /api/hazards/:id', () => {
    it('ハザードのカテゴリや説明文を正常に更新できること', async () => {
      const res = await request(app)
        .put('/api/hazards/1')
        .field('type', 'Disaster')
        .field('description', '水路の増水に注意（更新済）');

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(1);
      expect(res.body.type).toBe('Disaster');
      expect(res.body.description).toBe('水路の増水に注意（更新済）');

      const fileData = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf8'));
      const target = fileData.find((h: any) => h.id === 1);
      expect(target.type).toBe('Disaster');
      expect(target.description).toBe('水路の増水に注意（更新済）');
    });

    it('危険度 level を指定して更新でき、省略時は既存の level を維持すること', async () => {
      const updateLv5 = await request(app)
        .put('/api/hazards/1')
        .field('type', 'Traffic')
        .field('description', '交通量が非常に多い')
        .field('level', '5');

      expect(updateLv5.status).toBe(200);
      expect(updateLv5.body.level).toBe(5);

      const keepLevel = await request(app)
        .put('/api/hazards/1')
        .field('type', 'Traffic')
        .field('description', '説明のみ更新');

      expect(keepLevel.status).toBe(200);
      expect(keepLevel.body.level).toBe(5);
    });

    it('存在しないハザードIDを更新しようとした場合は 404 エラーを返すこと', async () => {
      const res = await request(app)
        .put('/api/hazards/9999')
        .field('type', 'Other')
        .field('description', '存在しないデータ');

      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/hazards/:id', () => {
    it('指定したハザードを正常に削除（解決）できること', async () => {
      const res = await request(app).delete('/api/hazards/1');
      expect(res.status).toBe(200);
      expect(res.text).toBe('Hazard resolved');

      const fileData = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf8'));
      expect(fileData.length).toBe(1);
      expect(fileData.find((h: any) => h.id === 1)).toBeUndefined();
    });

    it('画像が設定されたハザードを削除した際、画像ファイルがクリーンアップされること (BUG-007)', async () => {
      const uploadsDir = path.join(__dirname, '..', 'uploads');
      if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
      const testImageName = `test-delete-${Date.now()}.jpg`;
      const testImagePath = path.join(uploadsDir, testImageName);
      fs.writeFileSync(testImagePath, 'dummy content');

      // データファイルに画像付きハザードを追加
      const hazards = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf8'));
      hazards.push({
        id: 99,
        lat: 35.69,
        lng: 139.69,
        type: 'Traffic',
        description: '画像付きテストハザード',
        imageUrl: `http://localhost:3001/uploads/${testImageName}`,
        comments: []
      });
      fs.writeFileSync(TEST_DATA_FILE, JSON.stringify(hazards, null, 2), 'utf8');

      const res = await request(app).delete('/api/hazards/99');
      expect(res.status).toBe(200);
      expect(fs.existsSync(testImagePath)).toBe(false);
    });
  });

  describe('AI Endpoints (/api/ai)', () => {
    it('POST /api/ai/analyze-hazard でカテゴリと危険度が正しく判定されること', async () => {
      const res = await request(app)
        .post('/api/ai/analyze-hazard')
        .send({ description: '交差点で車が猛スピードで走っていて危ない' });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('type');
      expect(res.body.type).toBe('Traffic');
      expect(res.body).toHaveProperty('dangerLevel');
      expect(typeof res.body.dangerLevel).toBe('number');
    });

    it('POST /api/ai/advice で子供向けアドバイスと advice プロパティが返ること', async () => {
      const res = await request(app)
        .post('/api/ai/advice')
        .send({ description: '街灯が切れていて夜道が真っ暗', type: 'Lighting' });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('advice');
      expect(res.body).toHaveProperty('forKids');
      expect(res.body).toHaveProperty('forAdults');
      expect(typeof res.body.advice).toBe('string');
      expect(res.body.advice.length).toBeGreaterThan(20);
      expect(Array.isArray(res.body.actionPoints)).toBe(true);
      expect(res.body.actionPoints.length).toBeGreaterThan(0);
    });

    it('POST /api/ai/advice で場所・種類ごとに異なる詳しいアドバイスが返ること', async () => {
      const cases = [
        { description: '【洪水浸水想定区域】倉津川周辺 浸水想定エリア', type: 'Disaster', dangerLevel: 4 },
        { description: '【土砂災害警戒区域】舞鶴山周辺 土砂災害警戒区域', type: 'Disaster', dangerLevel: 3 },
        { description: '【指定緊急避難場所】天童市立中部小学校 体育館', type: 'Shelter', dangerLevel: 1 },
        { description: '【AED設置場所・救急】天童市市民プラザ（パルテ AED）', type: 'AED', dangerLevel: 1 },
        { description: '【警察・交番】天童警察署 天童駅前交番', type: 'Crime', dangerLevel: 1 }
      ];

      const responses = await Promise.all(
        cases.map((payload) => request(app).post('/api/ai/advice').send(payload))
      );

      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(res.body.forKids.length).toBeGreaterThan(40);
        expect(res.body.forAdults.length).toBeGreaterThan(30);
      }

      const uniqueAdvices = new Set(responses.map((r) => r.body.forKids));
      expect(uniqueAdvices.size).toBe(cases.length);
    });
  });

  describe('Nearby Hazards Endpoint (GET /api/hazards/nearby)', () => {
    it('中心座標と半径を指定して近傍ハザードを取得できること', async () => {
      const res = await request(app)
        .get('/api/hazards/nearby')
        .query({ lat: 35.6895, lng: 139.6917, radius: 1000 });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('center');
      expect(res.body).toHaveProperty('radiusMeters', 1000);
      expect(res.body).toHaveProperty('hazards');
      expect(Array.isArray(res.body.hazards)).toBe(true);
      expect(res.body.hazards.length).toBeGreaterThan(0);
      expect(res.body.hazards[0]).toHaveProperty('distanceMeters');
      expect(res.body.hazards[0]).toHaveProperty('walkTimeMinutes');
    });

    it('カテゴリ指定でフィルタリングできること', async () => {
      const res = await request(app)
        .get('/api/hazards/nearby')
        .query({ lat: 35.6895, lng: 139.6917, radius: 1000, type: 'Traffic' });

      expect(res.status).toBe(200);
      expect(res.body.hazards.every((h: any) => h.type === 'Traffic')).toBe(true);
    });

    it('緯度または経度が不正な場合は 400 エラーを返すこと', async () => {
      const res = await request(app)
        .get('/api/hazards/nearby')
        .query({ lat: 'invalid', lng: 139.6917 });

      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error');
    });
  });

  describe('Location Alert Trigger (POST /api/alerts/trigger)', () => {
    it('現在位置から接近アラートが正常に判定されること', async () => {
      const res = await request(app)
        .post('/api/alerts/trigger')
        .send({ lat: 35.6895, lng: 139.6917, alertRadius: 500 });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('currentLocation');
      expect(res.body).toHaveProperty('hasAlert');
      expect(res.body).toHaveProperty('highestLevel');
      expect(res.body).toHaveProperty('alerts');
      expect(Array.isArray(res.body.alerts)).toBe(true);
    });

    it('緯度経度が欠落している場合は 400 エラーを返すこと', async () => {
      const res = await request(app)
        .post('/api/alerts/trigger')
        .send({ alertRadius: 100 });

      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error');
    });
  });

  describe('Hazard Statistics Endpoint (GET /api/hazards/stats)', () => {
    it('統計データが正常に返されること', async () => {
      const res = await request(app).get('/api/hazards/stats');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('totalHazards');
      expect(res.body).toHaveProperty('byCategory');
      expect(Array.isArray(res.body.byCategory)).toBe(true);
      expect(res.body).toHaveProperty('overallRiskLevel');
      expect(res.body).toHaveProperty('adviceForKids');
    });
  });

  describe('User Feedback API (/api/feedback)', () => {
    it('フィードバックを正常に投稿および取得できること', async () => {
      const postRes = await request(app)
        .post('/api/feedback')
        .send({ rating: 5, comment: 'とても使いやすいマップです！' });

      expect(postRes.status).toBe(201);
      expect(postRes.body).toHaveProperty('id');
      expect(postRes.body.comment).toBe('とても使いやすいマップです！');

      const getRes = await request(app).get('/api/feedback');
      expect(getRes.status).toBe(200);
      expect(Array.isArray(getRes.body)).toBe(true);
      expect(getRes.body.some((f: any) => f.comment === 'とても使いやすいマップです！')).toBe(true);
    });
  });

  describe('Hazard Validation Error Handling', () => {
    it('POST /api/hazards で無効な座標の場合は 400 エラーを返すこと', async () => {
      const res = await request(app)
        .post('/api/hazards')
        .field('lat', 'not-a-number')
        .field('lng', 'not-a-number')
        .field('type', 'Traffic');

      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error', 'Invalid coordinates');
    });
  });
});

