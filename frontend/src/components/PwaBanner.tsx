import React, { useState } from 'react';
import { usePWA } from '../utils/usePWA';

// iOS Safari向けホーム画面追加ガイドモーダル
export const IosInstallGuideModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem'
      }}
    >
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'white',
          borderRadius: '20px',
          padding: '1.5rem',
          maxWidth: '380px',
          width: '100%',
          boxShadow: '0 10px 25px rgba(0,0,0,0.25)',
          textAlign: 'center'
        }}
      >
        <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>📲</div>
        <h3 style={{ margin: '0 0 0.8rem 0', color: '#2C3E50', fontSize: '1.2rem', fontWeight: 900 }}>
          アプリをホーム画面にいれよう！
        </h3>
        <p style={{ fontSize: '0.85rem', color: '#666', marginBottom: '1.2rem', lineHeight: 1.5 }}>
          iPhoneやiPadのホーム画面にアイコンをおくと、いつでもワンタップですぐに地図をひらけるよ！
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', textAlign: 'left', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', background: '#F8F9FA', padding: '0.6rem 0.8rem', borderRadius: '12px' }}>
            <span style={{ fontSize: '1.4rem' }}>1️⃣</span>
            <span style={{ fontSize: '0.85rem', color: '#333' }}>
              Safariの下にある <strong>共有ボタン（四角から矢印 📤）</strong> をおす
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', background: '#F8F9FA', padding: '0.6rem 0.8rem', borderRadius: '12px' }}>
            <span style={{ fontSize: '1.4rem' }}>2️⃣</span>
            <span style={{ fontSize: '0.85rem', color: '#333' }}>
              メニューをスクロールして <strong>「ホーム画面に追加 ➕」</strong> をえらぶ
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', background: '#F8F9FA', padding: '0.6rem 0.8rem', borderRadius: '12px' }}>
            <span style={{ fontSize: '1.4rem' }}>3️⃣</span>
            <span style={{ fontSize: '0.85rem', color: '#333' }}>
              右上の <strong>「追加」</strong> をおせば完了！🎉
            </span>
          </div>
        </div>

        <button
          onClick={onClose}
          style={{
            width: '100%',
            padding: '0.7rem',
            backgroundColor: '#FF6B6B',
            color: 'white',
            border: 'none',
            borderRadius: '14px',
            fontWeight: 'bold',
            fontSize: '0.95rem',
            cursor: 'pointer',
            boxShadow: '0 3px 8px rgba(255,107,107,0.4)'
          }}
        >
          わかった！👍
        </button>
      </div>
    </div>
  );
};

// 📶 オフライン検知 & 更新バナー
export const PwaBanner: React.FC<{ onNotify?: (msg: string) => void }> = () => {
  const {
    needRefresh,
    offlineReady,
    isOnline,
    applyUpdate,
    dismissRefresh,
    dismissOfflineReady
  } = usePWA();

  return (
    <>
      {/* 📶 オフライン検知バナー */}
      {!isOnline && (
        <div
          role="alert"
          style={{
            backgroundColor: '#F39C12',
            color: 'white',
            padding: '0.4rem 1rem',
            textAlign: 'center',
            fontSize: '0.85rem',
            fontWeight: 'bold',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.5rem',
            boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            zIndex: 1001
          }}
        >
          <span>📶</span>
          <span>いま電波がとどかないよ（保存された地図を表示中 😊）</span>
        </div>
      )}

      {/* 🎉 新バージョン更新通知バー */}
      {needRefresh && (
        <div
          role="status"
          style={{
            backgroundColor: '#2ECC71',
            color: 'white',
            padding: '0.5rem 1rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 3px 8px rgba(46, 204, 113, 0.4)',
            zIndex: 1002
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', fontWeight: 'bold' }}>
            <span>✨</span>
            <span>あたらしいバージョンがあるよ！</span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              onClick={() => applyUpdate()}
              style={{
                backgroundColor: 'white',
                color: '#27AE60',
                border: 'none',
                padding: '0.3rem 0.8rem',
                borderRadius: '12px',
                fontWeight: 'bold',
                fontSize: '0.8rem',
                cursor: 'pointer',
                boxShadow: '0 2px 4px rgba(0,0,0,0.15)'
              }}
            >
              いま更新する 🔄
            </button>
            <button
              onClick={() => dismissRefresh()}
              style={{
                backgroundColor: 'rgba(255,255,255,0.25)',
                color: 'white',
                border: 'none',
                padding: '0.3rem 0.6rem',
                borderRadius: '12px',
                fontSize: '0.75rem',
                cursor: 'pointer'
              }}
            >
              あとで
            </button>
          </div>
        </div>
      )}

      {/* 📦 オフラインキャッシュ完了通知 */}
      {offlineReady && (
        <div
          style={{
            backgroundColor: '#3498DB',
            color: 'white',
            padding: '0.4rem 1rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.8rem',
            zIndex: 1001
          }}
        >
          <span>💾 電波がなくても使えるように準備できたよ！</span>
          <button
            onClick={() => dismissOfflineReady()}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'white',
              fontSize: '1rem',
              cursor: 'pointer'
            }}
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
};

// ヘッダーやツールバーに配置するインストールボタン
export const PwaInstallButton: React.FC<{ onNotify?: (msg: string) => void }> = ({ onNotify }) => {
  const { canInstall, isIOS, promptInstall } = usePWA();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (!canInstall) return null;

  const handleClick = async () => {
    if (isIOS) {
      setShowIosGuide(true);
    } else {
      const ok = await promptInstall();
      if (ok && onNotify) {
        onNotify('🎉 アプリをホーム画面に追加したよ！');
      }
    }
  };

  return (
    <>
      <button
        onClick={handleClick}
        title="ホーム画面にアプリをいれる"
        style={{
          background: 'linear-gradient(135deg, #FF6B6B, #EE5253)',
          color: 'white',
          border: '2px solid white',
          borderRadius: '20px',
          padding: '0.4rem 0.8rem',
          fontWeight: 900,
          fontSize: '0.85rem',
          cursor: 'pointer',
          boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.3rem',
          animation: 'pulse 2s infinite ease-in-out'
        }}
      >
        <span>📲</span>
        <span>アプリをいれる</span>
      </button>

      <IosInstallGuideModal
        isOpen={showIosGuide}
        onClose={() => setShowIosGuide(false)}
      />
    </>
  );
};
