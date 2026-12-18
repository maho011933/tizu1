import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TEST_DB_DATA_FILE = path.join(__dirname, 'test_db_mode_hazards.json');
process.env.HAZARDS_DATA_FILE = TEST_DB_DATA_FILE;
process.env.NODE_ENV = 'test';

const mockQuery = vi.fn();

vi.mock('../db.js', async () => {
  const actual = await vi.importActual<typeof import('../db.js')>('../db.js');
  return {
    ...actual,
    isDbConnected: () => true,
    pool: {
      query: mockQuery,
    },
  };
});

const { app } = await import('../server.js');

describe('Backend DB Mode Hazard Level Persistence', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DB_DATA_FILE)) {
      fs.unlinkSync(TEST_DB_DATA_FILE);
    }
  });

  it('GET /api/hazards の SQL クエリに level と timeOfDay が含まれ、返却されること', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          type: 'Traffic',
          description: '危険度5の交差点',
          level: 5,
          timeOfDay: 'evening',
          imageUrl: null,
          lat: 38.35,
          lng: 140.37,
          comments: [],
        },
        {
          id: 11,
          type: 'Lighting',
          description: '危険度2の街灯',
          level: 2,
          timeOfDay: 'night',
          imageUrl: null,
          lat: 38.36,
          lng: 140.38,
          comments: [],
        },
      ],
    });

    const res = await request(app).get('/api/hazards');
    expect(res.status).toBe(200);
    expect(res.body[0].level).toBe(5);
    expect(res.body[1].level).toBe(2);

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('COALESCE(level, 3) AS level');
  });

  it('POST /api/hazards で指定した危険度 (2 や 5) が INSERT クエリに渡されること', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          type: 'Crime',
          description: '不審者情報',
          level: 5,
          timeOfDay: 'night',
          imageUrl: null,
          lat: 38.35,
          lng: 140.37,
          comments: [],
        },
      ],
    });

    const res = await request(app)
      .post('/api/hazards')
      .field('lat', '38.35')
      .field('lng', '140.37')
      .field('type', 'Crime')
      .field('description', '不審者情報')
      .field('level', '5')
      .field('timeOfDay', 'night');

    expect(res.status).toBe(201);
    expect(res.body.level).toBe(5);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('INSERT INTO hazards (type, description, level, time_of_day');
    expect(params[2]).toBe(5);
    expect(params[3]).toBe('night');
  });

  it('PUT /api/hazards/:id で指定した危険度 (2) が UPDATE クエリに渡されること', async () => {
    mockQuery
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ imageUrl: null }] })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 42,
            type: 'Lighting',
            description: '街灯が少し暗い',
            level: 2,
            timeOfDay: 'all',
            imageUrl: null,
            lat: 38.35,
            lng: 140.37,
            comments: [],
          },
        ],
      });

    const res = await request(app)
      .put('/api/hazards/42')
      .field('type', 'Lighting')
      .field('description', '街灯が少し暗い')
      .field('level', '2');

    expect(res.status).toBe(200);
    expect(res.body.level).toBe(2);

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toContain('level = COALESCE($3, level)');
    expect(updateParams[2]).toBe(2);
  });
});
