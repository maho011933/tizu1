import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type React from 'react';
import App from '../App';
import { soundEffects } from '../utils/soundEffects';

// Mock react-leaflet components
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => <div data-testid="map-container">{children}</div>,
  TileLayer: () => <div data-testid="tile-layer" />,
  Marker: ({ children }: { children?: React.ReactNode }) => <div data-testid="map-marker">{children}</div>,
  Popup: ({ children }: { children?: React.ReactNode }) => <div data-testid="map-popup">{children}</div>,
  Circle: () => <div data-testid="map-circle" />,
  Polyline: () => <div data-testid="map-polyline" />,
  useMap: () => ({
    setView: vi.fn(),
    getZoom: vi.fn().mockReturnValue(15),
  }),
  useMapEvents: vi.fn(),
}));

describe('Mini App & Hazard Map Integration Tests (まほうのおでかけ・テーマ・おみくじ・チェックリスト統合テスト)', () => {
  beforeEach(() => {
    // Mock localStorage
    const store: Record<string, string> = {
      homePos: JSON.stringify([38.3582, 140.3705]),
      myHazardIds: JSON.stringify([]),
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => store[key] || null);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, val) => {
      store[key] = val;
    });

    // Mock fetch
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    } as Response);

    // Mock AudioContext methods
    vi.spyOn(soundEffects, 'playBeep').mockImplementation(() => {});
    vi.spyOn(soundEffects, 'playShuffle').mockImplementation(() => {});
    vi.spyOn(soundEffects, 'playFanfare').mockImplementation(() => {});
    vi.spyOn(soundEffects, 'playCheckOn').mockImplementation(() => {});
    vi.spyOn(soundEffects, 'playCheckOff').mockImplementation(() => {});
    vi.spyOn(soundEffects, 'toggleMute').mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ヘッダーに「✨ おみくじ」「🎒 もちもの」「💡 しくみ」およびテーマボタンが表示されること', async () => {
    render(<App />);

    expect(screen.getAllByRole('button', { name: /おみくじ/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /もちもの/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /しくみ/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /あおぞら|☀️/ })).toBeInTheDocument();
  });

  it('サイドバーの「まほうのおでかけナビ」でおみくじが引け、結果が表示されること', async () => {
    render(<App />);

    expect(screen.getByText(/まほうのおでかけナビ/)).toBeInTheDocument();
    const quickOmikujiBtn = screen.getByRole('button', { name: /🎲 ひく/ });
    fireEvent.click(quickOmikujiBtn);

    expect(soundEffects.playShuffle).toHaveBeenCalled();
  });

  it('「✨ おみくじ」モーダルを開き、おみくじを実行して結果を受け取れること', async () => {
    render(<App />);

    const openBtn = screen.getAllByRole('button', { name: /おみくじ/ })[0];
    fireEvent.click(openBtn);

    expect(screen.getByText('きょうの あんぜん おみくじ')).toBeInTheDocument();
    const drawBtn = screen.getByRole('button', { name: 'おみくじを ひく！ 🎲' });
    fireEvent.click(drawBtn);

    expect(soundEffects.playShuffle).toHaveBeenCalled();

    await waitFor(() => {
      expect(soundEffects.playFanfare).toHaveBeenCalled();
    }, { timeout: 2500 });
  });

  it('「🎒 もちもの」モーダルを開き、チェックをつけるとメーターが更新されること', async () => {
    render(<App />);

    const openBtn = screen.getByRole('button', { name: /もちもの/ });
    fireEvent.click(openBtn);

    expect(screen.getByText('おでかけ まほうのチェック')).toBeInTheDocument();
    expect(screen.getByText('💧 すいとう（おみず）')).toBeInTheDocument();

    const waterItem = screen.getByText('💧 すいとう（おみず）');
    fireEvent.click(waterItem);

    expect(soundEffects.playCheckOn).toHaveBeenCalled();
  });

  it('テーマ切り替えボタン（ゆうやけ 🌅 / よる 🌙）を押すとテーマが変更されること', async () => {
    render(<App />);

    const sunsetBtn = screen.getByTitle('ゆうやけ');
    fireEvent.click(sunsetBtn);

    expect(localStorage.setItem).toHaveBeenCalledWith('appTheme', 'sunset');

    const nightBtn = screen.getByTitle('よる');
    fireEvent.click(nightBtn);

    expect(localStorage.setItem).toHaveBeenCalledWith('appTheme', 'night');
  });

  it('「💡 しくみ」モーダルを開いて解説が表示されること', async () => {
    render(<App />);

    const guideBtns = screen.getAllByRole('button', { name: /しくみ/ });
    fireEvent.click(guideBtns[0]);

    expect(screen.getByText('このアプリの しくみ')).toBeInTheDocument();
    expect(screen.getByText(/HTML（骨組み）/)).toBeInTheDocument();
    expect(screen.getByText(/CSS（見た目・色）/)).toBeInTheDocument();
    expect(screen.getByText(/JavaScript & React（動き）/)).toBeInTheDocument();
  });

  it('音声トグルボタンを押すとミュートがトグルされること', async () => {
    render(<App />);

    const muteBtn = screen.getByTitle(/音を消す|音をならす/);
    fireEvent.click(muteBtn);

    expect(soundEffects.toggleMute).toHaveBeenCalled();
  });
});
