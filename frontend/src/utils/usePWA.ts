import { useState, useEffect, useCallback } from 'react';

// beforeinstallprompt イベントの型定義
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export function usePWA() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [updateSWFn, setUpdateSWFn] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    // 1. スタンドアローンモード（PWA起動中）の判定
    if (typeof window !== 'undefined') {
      const isStandaloneMode = 
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
        document.referrer.includes('android-app://');
      setIsStandalone(Boolean(isStandaloneMode));

      // iOS端末の判定
      const userAgent = window.navigator.userAgent.toLowerCase();
      const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
      setIsIOS(isIOSDevice);
    }

    // 2. オンライン / オフライン状態の監視
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // 3. Android / PC Chrome の PWA インストールプロンプト監視
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    // 4. Service Worker 登録 & 更新ハンドリング
    // Vitest/JSDOMなどの非ブラウザ環境を考慮して動的インポート
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !import.meta.env.SSR) {
      import('virtual:pwa-register')
        .then(({ registerSW }) => {
          const update = registerSW({
            onNeedRefresh() {
              setNeedRefresh(true);
            },
            onOfflineReady() {
              setOfflineReady(true);
            },
            onRegisteredSW(swUrl, r) {
              console.log('Service Worker registered:', swUrl, r);
            },
            onRegisterError(error) {
              console.warn('Service Worker registration error:', error);
            }
          });
          setUpdateSWFn(() => update);
        })
        .catch((err) => {
          console.warn('PWA register module load error:', err);
        });
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // インストール実行関数 (Android / PC Chrome)
  const promptInstall = useCallback(async () => {
    if (!installPrompt) return false;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        return true;
      }
    } catch (err) {
      console.error('Install prompt error:', err);
    }
    return false;
  }, [installPrompt]);

  // 新バージョン適用 (Service Worker 更新)
  const applyUpdate = useCallback(async () => {
    if (updateSWFn) {
      await updateSWFn();
    }
  }, [updateSWFn]);

  return {
    needRefresh,
    offlineReady,
    isOnline,
    canInstall: !isStandalone && (Boolean(installPrompt) || isIOS),
    isStandalone,
    isIOS,
    promptInstall,
    applyUpdate,
    dismissRefresh: () => setNeedRefresh(false),
    dismissOfflineReady: () => setOfflineReady(false)
  };
}
