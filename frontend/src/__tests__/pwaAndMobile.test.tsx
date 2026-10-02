import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { PwaBanner, PwaInstallButton, IosInstallGuideModal } from '../components/PwaBanner';
import * as pwaHook from '../utils/usePWA';

describe('PWA & Mobile Features Tests (PWA・モバイル実機対応テスト)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('IosInstallGuideModal が isOpen=true のときにiPhone向け追加手順（1〜3ステップ）を表示すること', () => {
    const handleClose = vi.fn();
    render(<IosInstallGuideModal isOpen={true} onClose={handleClose} />);

    expect(screen.getByText('アプリをホーム画面にいれよう！')).toBeInTheDocument();
    expect(screen.getByText(/共有ボタン（四角から矢印 📤）/)).toBeInTheDocument();
    expect(screen.getByText(/ホーム画面に追加 ➕/)).toBeInTheDocument();
    expect(screen.getByText(/右上の/)).toBeInTheDocument();

    const closeBtn = screen.getByRole('button', { name: 'わかった！👍' });
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalled();
  });

  it('IosInstallGuideModal が isOpen=false のときは何もレンダリングされないこと', () => {
    const { container } = render(<IosInstallGuideModal isOpen={false} onClose={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('オフライン状態のときに「いま電波がとどかないよ」バナーを表示すること', () => {
    vi.spyOn(pwaHook, 'usePWA').mockReturnValue({
      needRefresh: false,
      offlineReady: false,
      isOnline: false,
      canInstall: false,
      isStandalone: false,
      isIOS: false,
      promptInstall: vi.fn().mockResolvedValue(true),
      applyUpdate: vi.fn().mockResolvedValue(undefined),
      dismissRefresh: vi.fn(),
      dismissOfflineReady: vi.fn()
    });

    render(<PwaBanner />);
    expect(screen.getByText(/いま電波がとどかないよ（保存された地図を表示中 😊）/)).toBeInTheDocument();
  });

  it('新バージョン検出時に更新通知バーが表示され、「いま更新する」ボタンで更新処理が実行されること', async () => {
    const applyUpdateMock = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(pwaHook, 'usePWA').mockReturnValue({
      needRefresh: true,
      offlineReady: false,
      isOnline: true,
      canInstall: false,
      isStandalone: false,
      isIOS: false,
      promptInstall: vi.fn().mockResolvedValue(true),
      applyUpdate: applyUpdateMock,
      dismissRefresh: vi.fn(),
      dismissOfflineReady: vi.fn()
    });

    render(<PwaBanner />);
    expect(screen.getByText('あたらしいバージョンがあるよ！')).toBeInTheDocument();
    
    const updateBtn = screen.getByRole('button', { name: 'いま更新する 🔄' });
    fireEvent.click(updateBtn);
    expect(applyUpdateMock).toHaveBeenCalled();
  });

  it('PwaInstallButton はインストール可能な場合に「アプリをいれる」ボタンを表示し、iOS端末ではガイドモーダルを開くこと', () => {
    vi.spyOn(pwaHook, 'usePWA').mockReturnValue({
      needRefresh: false,
      offlineReady: false,
      isOnline: true,
      canInstall: true,
      isStandalone: false,
      isIOS: true,
      promptInstall: vi.fn().mockResolvedValue(true),
      applyUpdate: vi.fn().mockResolvedValue(undefined),
      dismissRefresh: vi.fn(),
      dismissOfflineReady: vi.fn()
    });

    render(<PwaInstallButton />);
    const installBtn = screen.getByRole('button', { name: /アプリをいれる/ });
    expect(installBtn).toBeInTheDocument();

    // iOS端末でタップするとガイドモーダルが開くこと
    fireEvent.click(installBtn);
    expect(screen.getByText('アプリをホーム画面にいれよう！')).toBeInTheDocument();
  });

  it('すでにPWA（スタンドアローン）として起動している場合はインストールボタンが表示されないこと', () => {
    vi.spyOn(pwaHook, 'usePWA').mockReturnValue({
      needRefresh: false,
      offlineReady: false,
      isOnline: true,
      canInstall: false,
      isStandalone: true,
      isIOS: false,
      promptInstall: vi.fn().mockResolvedValue(true),
      applyUpdate: vi.fn().mockResolvedValue(undefined),
      dismissRefresh: vi.fn(),
      dismissOfflineReady: vi.fn()
    });

    const { container } = render(<PwaInstallButton />);
    expect(container.firstChild).toBeNull();
  });
});
