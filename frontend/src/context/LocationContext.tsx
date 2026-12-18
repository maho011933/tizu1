import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';

export interface LocationPoint {
  lat: number;
  lng: number;
  accuracy: number | null;
  timestamp: number;
  speed: number | null;
}

export interface AvatarOption {
  id: string;
  emoji: string;
  label: string;
  color: string;
  type: 'walk' | 'vehicle' | 'pet';
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'boy', emoji: '👦', label: 'おとこのこ', color: '#3498DB', type: 'walk' },
  { id: 'girl', emoji: '👧', label: 'おんなのこ', color: '#FF6B6B', type: 'walk' },
  { id: 'bike', emoji: '🚴‍♂️', label: 'じてんしゃ', color: '#2ECC71', type: 'vehicle' },
  { id: 'car', emoji: '🚗', label: 'くるま', color: '#E67E22', type: 'vehicle' },
  { id: 'cat', emoji: '🐱', label: 'ネコちゃん', color: '#F1C40F', type: 'pet' },
  { id: 'dog', emoji: '🐶', label: 'イヌちゃん', color: '#9B59B6', type: 'pet' },
  { id: 'robot', emoji: '🤖', label: 'ロボット', color: '#1ABC9C', type: 'walk' },
  { id: 'rabbit', emoji: '🐰', label: 'ウサギちゃん', color: '#E84393', type: 'pet' },
  { id: 'panda', emoji: '🐼', label: 'パンダ', color: '#34495E', type: 'pet' },
  { id: 'dino', emoji: '🦖', label: 'きょうりゅう', color: '#27AE60', type: 'pet' },
  { id: 'komodo', emoji: '🦎', label: 'コモドドラゴン', color: '#16A085', type: 'pet' },
];

export interface LocationContextType {
  userPos: [number, number] | null;
  accuracy: number | null;
  heading: number | null;
  isMoving: boolean;
  isTracking: boolean;
  locationHistory: LocationPoint[];
  error: string | null;
  avatar: string;
  setAvatar: (avatarId: string) => void;
  isSimulating: boolean;
  toggleSimulation: () => void;
  startTracking: () => void;
  stopTracking: () => void;
  requestCurrentLocation: (onLocated?: (pos: [number, number]) => void) => void;
  clearHistory: () => void;
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

// 大円距離に基づく方位角（0〜360度）の計算
export function calculateHeading(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (lat1 === lat2 && lng1 === lng2) return 0;
  const dLng = (lng2 - lng1) * (Math.PI / 180);
  const lat1Rad = lat1 * (Math.PI / 180);
  const lat2Rad = lat2 * (Math.PI / 180);
  const y = Math.sin(dLng) * Math.cos(lat2Rad);
  const x = Math.cos(lat1Rad) * Math.sin(lat2Rad) -
            Math.sin(lat1Rad) * Math.cos(lat2Rad) * Math.cos(dLng);
  const brng = Math.atan2(y, x) * (180 / Math.PI);
  return (brng + 360) % 360;
}

// localStorageからアバターを安全に読み出す
function getStoredAvatar(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem('user_avatar');
      if (saved && AVATAR_OPTIONS.some(a => a.id === saved)) {
        return saved;
      }
    }
  } catch (err) {
    console.warn('Failed to read avatar from localStorage:', err);
  }
  return 'boy';
}

export const LocationProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [userPos, setUserPos] = useState<[number, number] | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [isMoving, setIsMoving] = useState<boolean>(false);
  const [isTracking, setIsTracking] = useState<boolean>(true);
  const [locationHistory, setLocationHistory] = useState<LocationPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const fallbackTriedRef = useRef<boolean>(false);
  
  // アバター選択 (ローカルストレージに安全に保存)
  const [avatar, setAvatarState] = useState<string>(getStoredAvatar);

  // おさんぽデモシミュレーション
  const [isSimulating, setIsSimulating] = useState<boolean>(false);

  const setAvatar = useCallback((newAvatarId: string) => {
    setAvatarState(newAvatarId);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('user_avatar', newAvatarId);
      }
    } catch (err) {
      console.warn('Failed to save avatar to localStorage:', err);
    }
  }, []);

  const handlePositionSuccess = useCallback((position: GeolocationPosition) => {
    if (isSimulating) return; // シミュレーション中は実際の位置を上書きしない

    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const acc = position.coords.accuracy;
    const spd = position.coords.speed;
    const gpsHeading = position.coords.heading;

    const point: LocationPoint = {
      lat,
      lng,
      accuracy: acc,
      timestamp: position.timestamp,
      speed: spd
    };

    setUserPos(prevPos => {
      if (prevPos) {
        const [prevLat, prevLng] = prevPos;
        const dist = Math.hypot(lat - prevLat, lng - prevLng) * 111000;
        
        if (dist > 1.5) { // 1.5メートル以上動いた場合
          setIsMoving(true);
          const computedHeading = calculateHeading(prevLat, prevLng, lat, lng);
          setHeading(gpsHeading !== null && !isNaN(gpsHeading) ? gpsHeading : computedHeading);
        } else {
          setIsMoving(false);
        }
      }
      return [lat, lng];
    });

    setAccuracy(acc);
    setError(null);
    fallbackTriedRef.current = false;

    setLocationHistory(prev => {
      if (prev.length > 0) {
        const last = prev[prev.length - 1];
        const dist = Math.hypot(lat - last.lat, lng - last.lng) * 111000;
        if (dist < 3) return prev;
      }
      return [...prev.slice(-49), point];
    });
  }, [isSimulating]);

  const handlePositionError = useCallback((err: GeolocationPositionError) => {
    let msg = '位置情報の取得に失敗しました';
    if (err.code === err.PERMISSION_DENIED) {
      msg = '位置情報の使用が許可されていません';
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      msg = '位置情報が利用できません';
    } else if (err.code === err.TIMEOUT) {
      msg = '位置情報の取得がタイムアウトしました';
    }
    setError(msg);
    console.warn("Geolocation watch error:", err);

    if (
      (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) &&
      !fallbackTriedRef.current &&
      typeof window !== 'undefined' &&
      'geolocation' in navigator &&
      typeof navigator.geolocation.getCurrentPosition === 'function'
    ) {
      fallbackTriedRef.current = true;
      navigator.geolocation.getCurrentPosition(
        handlePositionSuccess,
        () => {
          // 低精度フォールバック失敗時は元のエラーメッセージを維持
        },
        {
          enableHighAccuracy: false,
          timeout: 15000,
          maximumAge: 60000
        }
      );
    }
  }, [handlePositionSuccess]);

  const startTracking = useCallback(() => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setError("お使いのブラウザは位置情報(Geolocation)に対応していません");
      return;
    }

    if (watchIdRef.current !== null) return;

    try {
      const id = navigator.geolocation.watchPosition(
        handlePositionSuccess,
        handlePositionError,
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 1000
        }
      );
      watchIdRef.current = id;
      setIsTracking(true);
    } catch (err) {
      console.warn("Failed to watchPosition:", err);
      setError("位置情報の取得を開始できませんでした");
    }
  }, [handlePositionSuccess, handlePositionError]);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      if (typeof window !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = null;
    }
    setIsTracking(false);
  }, []);

  const requestCurrentLocation = useCallback((onLocated?: (pos: [number, number]) => void) => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setError('お使いのブラウザは位置情報(Geolocation)に対応していません');
      return;
    }

    setError(null);
    fallbackTriedRef.current = false;

    if (watchIdRef.current !== null && typeof navigator.geolocation.clearWatch === 'function') {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    startTracking();

    if (typeof navigator.geolocation.getCurrentPosition === 'function') {
      const onFirstFix = (position: GeolocationPosition) => {
        handlePositionSuccess(position);
        onLocated?.([position.coords.latitude, position.coords.longitude]);
      };

      navigator.geolocation.getCurrentPosition(
        onFirstFix,
        (err) => {
          if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
            navigator.geolocation.getCurrentPosition(
              onFirstFix,
              handlePositionError,
              {
                enableHighAccuracy: false,
                timeout: 15000,
                maximumAge: 60000
              }
            );
          } else {
            handlePositionError(err);
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 10000
        }
      );
    }
  }, [startTracking, handlePositionSuccess, handlePositionError]);

  const clearHistory = useCallback(() => {
    setLocationHistory([]);
  }, []);

  const toggleSimulation = useCallback(() => {
    setIsSimulating(prev => !prev);
  }, []);

  // おさんぽデモシミュレーションの処理ループ
  useEffect(() => {
    if (!isSimulating) return;

    // 現在地がなければ東京駅付近を初期位置に設定
    const baseLat = userPos ? userPos[0] : 35.681236;
    const baseLng = userPos ? userPos[1] : 139.767125;

    let step = 0;
    const radius = 0.0015; // 周回半径

    setIsMoving(true);

    const interval = setInterval(() => {
      step += 1;
      const angle = (step * 8) * (Math.PI / 180);
      const nextLat = baseLat + radius * Math.sin(angle);
      const nextLng = baseLng + radius * Math.cos(angle);

      // 移動方向の角度
      const nextAngleDeg = ((step * 8) + 90) % 360;

      setUserPos([nextLat, nextLng]);
      setHeading(nextAngleDeg);
      setAccuracy(5);

      setLocationHistory(prev => [
        ...prev.slice(-49),
        {
          lat: nextLat,
          lng: nextLng,
          accuracy: 5,
          timestamp: Date.now(),
          speed: 1.2
        }
      ]);
    }, 800);

    return () => {
      clearInterval(interval);
      setIsMoving(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSimulating]);

  // 移動判定の自動停止タイマー（実測時）
  useEffect(() => {
    if (isSimulating) return;
    if (isMoving) {
      const timer = setTimeout(() => {
        setIsMoving(false);
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [isMoving, isSimulating]);

  useEffect(() => {
    if (isTracking && watchIdRef.current === null) {
      startTracking();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isTracking && watchIdRef.current === null) {
        startTracking();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isTracking, startTracking]);

  // アンマウント時の完全クリーンアップ
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        if (typeof window !== 'undefined' && 'geolocation' in navigator) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        watchIdRef.current = null;
      }
    };
  }, []);

  return (
    <LocationContext.Provider
      value={{
        userPos,
        accuracy,
        heading,
        isMoving,
        isTracking,
        locationHistory,
        error,
        avatar,
        setAvatar,
        isSimulating,
        toggleSimulation,
        startTracking,
        stopTracking,
        requestCurrentLocation,
        clearHistory
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};

export const useLocation = (): LocationContextType => {
  const context = useContext(LocationContext);
  if (!context) {
    return {
      userPos: null,
      accuracy: null,
      heading: null,
      isMoving: false,
      isTracking: false,
      locationHistory: [],
      error: null,
      avatar: 'boy',
      setAvatar: () => {},
      isSimulating: false,
      toggleSimulation: () => {},
      startTracking: () => {},
      stopTracking: () => {},
      requestCurrentLocation: () => {},
      clearHistory: () => {}
    };
  }
  return context;
};

