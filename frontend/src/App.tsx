import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle, Polyline, useMapEvents, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './App.css';
import L from 'leaflet';
import { useLocation, AVATAR_OPTIONS } from './context/LocationContext';
import { getMarkerIcon, getHomeIcon, typeLabels, typeColors } from './utils/mapUtils';
import type { EnhancedHazard } from './types';
import { PwaBanner, PwaInstallButton } from './components/PwaBanner';

// Leaflet デフォルトアイコン設定
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

const DefaultIcon = L.icon({
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41]
});
L.Marker.prototype.options.icon = DefaultIcon;

// 天童市役所（初期位置）
const TENDO_POS: [number, number] = [38.3582, 140.3705];

// 世界地図が横に何個も繰り返されないよう、表示範囲を1周分に制限
const WORLD_BOUNDS: L.LatLngBoundsExpression = [
  [-85.05112878, -180],
  [85.05112878, 180]
];

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

const resolveImageUrl = (url?: string | null): string => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('blob:')) {
    return url;
  }
  return `${API_BASE}${url.startsWith('/') ? '' : '/'}${url}`;
};

// マップ移動ヘルパー
const MapUpdater: React.FC<{ center: [number, number]; zoom?: number }> = ({ center, zoom }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom || map.getZoom());
  }, [center, zoom, map]);
  return null;
};

// スマホ表示切り替え・リサイズ時のLeafletサイズ再計算ヘルパー
const MapResizer: React.FC<{ trigger: string }> = ({ trigger }) => {
  const map = useMap();
  useEffect(() => {
    const refreshSize = () => {
      if (typeof map.invalidateSize === 'function') {
        map.invalidateSize();
      }
    };
    const timer = setTimeout(refreshSize, 60);
    window.addEventListener('resize', refreshSize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', refreshSize);
    };
  }, [map, trigger]);
  return null;
};

// マップクリックによる座標選択
const MapClickHandler: React.FC<{ onMapClick: (lat: number, lng: number) => void }> = ({ onMapClick }) => {
  useMapEvents({
    click: (e) => {
      onMapClick(e.latlng.lat, e.latlng.lng);
    }
  });
  return null;
};

function App() {
  const [hazards, setHazards] = useState<EnhancedHazard[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [mapCenter, setMapCenter] = useState<[number, number]>(TENDO_POS);
  const [zoomLevel, setZoomLevel] = useState<number>(15);

  // 📷 写真撮影・選択用 ref
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ヒートマップ表示モード
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);

  // 自宅位置
  const [homePos, setHomePos] = useState<[number, number] | null>(() => {
    const saved = localStorage.getItem('homePos');
    return saved ? JSON.parse(saved) : null;
  });

  // 自分の投稿IDリスト
  const [myHazardIds, setMyHazardIds] = useState<number[]>(() => {
    const saved = localStorage.getItem('myHazardIds');
    return saved ? JSON.parse(saved) : [];
  });

  // フォーム用ステート
  const [selectedPos, setSelectedPos] = useState<[number, number] | null>(null);
  const [formType, setFormType] = useState<string>('Traffic');
  const [formDescription, setFormDescription] = useState<string>('');
  const [formLevel, setFormLevel] = useState<number>(3);
  const [formTimeOfDay, setFormTimeOfDay] = useState<string>('all');
  const [formImage, setFormImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [editingHazard, setEditingHazard] = useState<EnhancedHazard | null>(null);
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);

  // コメント入力ステート
  const [commentInputs, setCommentInputs] = useState<Record<number, string>>({});

  // AIあんぜんアドバイス
  const [aiAdviceMap, setAiAdviceMap] = useState<Record<number, { advice: string; loading: boolean }>>({});

  // 避難所 / AED 案内ルート
  const [guideRoute, setGuideRoute] = useState<{ target: EnhancedHazard; polyline: [number, number][] } | null>(null);

  // ユーザーフィードバックモーダル
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [feedbackRole, setFeedbackRole] = useState<'child' | 'parent'>('child');
  const [feedbackRating, setFeedbackRating] = useState<number>(5);
  const [feedbackText, setFeedbackText] = useState<string>('');
  const [parentRating, setParentRating] = useState<string>('とても満足');
  const [parentComment, setParentComment] = useState<string>('');
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  // アバター選択モーダル
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);

  // トースト通知
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // スマホ用タブ切り替え（ちず / ほうこく / いちらん）& 凡例開閉
  const [mobileTab, setMobileTab] = useState<'map' | 'form' | 'list'>('map');
  const isCompactViewport = () =>
    typeof window !== 'undefined' &&
    (window.innerWidth <= 768 || (window.innerWidth <= 960 && window.innerHeight <= 540));
  const [isLegendOpen, setIsLegendOpen] = useState<boolean>(() => !isCompactViewport());

  // 画面回転でスマホ横画面になった場合は凡例を自動で折りたたみ地図を広く表示
  useEffect(() => {
    const handleOrientationResize = () => {
      if (window.innerWidth <= 960 && window.innerHeight <= 540) {
        setIsLegendOpen(false);
      }
    };
    window.addEventListener('orientationchange', handleOrientationResize);
    return () => window.removeEventListener('orientationchange', handleOrientationResize);
  }, []);

  // 位置情報コンテキスト
  const {
    userPos,
    heading,
    isMoving,
    avatar,
    setAvatar,
    isSimulating,
    toggleSimulation
  } = useLocation();

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  }, []);

  // ハザード一覧取得
  const fetchHazards = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/hazards`);
      if (res.ok) {
        const data = await res.json();
        setHazards(data);
      } else {
        showToast('⚠️ データの読み込みにしっぱいしたよ');
      }
    } catch (err) {
      console.error('Failed to fetch hazards:', err);
      showToast('⚠️ つうしんに しっぱいしたよ。サーバーの ようすを かくにんしてね');
    }
  }, [showToast]);

  useEffect(() => {
    fetchHazards();
  }, [fetchHazards]);

  // 📱 PWAショートカット検知
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // PWAショートカット (URLクエリ ?action=report) のハンドリング
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'report') {
        setMobileTab('form');
      }
    } catch {
      // ignore
    }

    return () => {
      // no resize listener
    };
  }, []);

  // SSE 接近通知の購読
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(`${API_BASE}/api/alerts/stream`);
      eventSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.hasAlert && payload.alerts && payload.alerts.length > 0) {
            const topAlert = payload.alerts[0];
            showToast(`⚠️ 【ちかくの危険】${topAlert.message}`);
          }
        } catch {
          // ignore
        }
      };
    } catch (err) {
      console.warn('SSE connection error:', err);
    }
    return () => {
      eventSource?.close();
    };
  }, [showToast]);

  // カテゴリ絞り込み
  const filteredHazards = useMemo(() => {
    if (selectedCategory === 'ALL') return hazards;
    return hazards.filter(h => h.type === selectedCategory);
  }, [hazards, selectedCategory]);

  // カテゴリ別件数集計
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: hazards.length };
    hazards.forEach(h => {
      counts[h.type] = (counts[h.type] || 0) + 1;
    });
    return counts;
  }, [hazards]);

  // 自分の投稿かどうか
  const isMyHazard = useCallback((id: number) => {
    return myHazardIds.includes(id);
  }, [myHazardIds]);

  // 自宅を設定
  const setAsHome = (lat: number, lng: number) => {
    const pos: [number, number] = [lat, lng];
    setHomePos(pos);
    localStorage.setItem('homePos', JSON.stringify(pos));
    showToast('🏠 いつものばしょ（自宅）を登録したよ！');
  };

  // マップクリック時の座標選択
  const handleMapClick = (lat: number, lng: number) => {
    setSelectedPos([lat, lng]);
    if (isCompactViewport() && mobileTab === 'map') {
      showToast('📍 ばしょをえらんだよ！下の「📝ほうこく」から送信できるよ');
    }
  };

  // 編集開始
  const handleStartEdit = (h: EnhancedHazard) => {
    setEditingHazard(h);
    setSelectedPos([h.lat, h.lng]);
    setFormType(h.type);
    setFormDescription(h.description);
    setFormLevel(h.level || h.dangerLevel || 3);
    setFormTimeOfDay(h.timeOfDay || 'all');
    setImagePreview(h.imageUrl || null);
    setFormImage(null);
    setMobileTab('form');
  };

  // 編集キャンセル
  const handleCancelEdit = () => {
    setEditingHazard(null);
    setSelectedPos(null);
    setFormDescription('');
    setFormImage(null);
    setImagePreview(null);
    setFormLevel(3);
  };

  // 写真選択
  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFormImage(file);
      setImagePreview(URL.createObjectURL(file));
    }
  };

  // Gemini AI 自動判定
  const handleAiAutoTag = async () => {
    if (!formDescription.trim()) {
      showToast('💡 先に説明文を入力してね！');
      return;
    }
    setIsAiAnalyzing(true);
    try {
      const res = await fetch(`${API_BASE}/api/ai/analyze-hazard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: formDescription })
      });
      if (res.ok) {
        const data = await res.json();
        const suggestedType = data.type || data.suggestedType;
        if (suggestedType) setFormType(suggestedType);
        if (data.dangerLevel) setFormLevel(data.dangerLevel);
        showToast('✨ AIがカテゴリと危険度を自動判定したよ！');
      } else {
        showToast('⚠️ AIの判定が混み合っています');
      }
    } catch {
      showToast('⚠️ AI接続に失敗しました');
    } finally {
      setIsAiAnalyzing(false);
    }
  };

  // 投稿 / 更新送信
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPos) {
      alert('ちずを おして ばしょを えらんでね！');
      return;
    }

    const formData = new FormData();
    formData.append('lat', selectedPos[0].toString());
    formData.append('lng', selectedPos[1].toString());
    formData.append('type', formType);
    formData.append('description', formDescription);
    formData.append('level', formLevel.toString());
    formData.append('timeOfDay', formTimeOfDay);
    if (formImage) {
      formData.append('image', formImage);
    }

    try {
      if (editingHazard) {
        // 更新
        const res = await fetch(`${API_BASE}/api/hazards/${editingHazard.id}`, {
          method: 'PUT',
          body: formData
        });
        if (res.ok) {
          showToast('✨ 危険情報を更新したよ！');
          handleCancelEdit();
          setMobileTab('map');
          fetchHazards();
        } else {
          showToast('⚠️ 危険情報の更新にしっぱいしたよ');
        }
      } else {
        // 新規登録
        const res = await fetch(`${API_BASE}/api/hazards`, {
          method: 'POST',
          body: formData
        });
        if (res.ok) {
          const newHazard = await res.json();
          const nextMyIds = [...myHazardIds, newHazard.id];
          setMyHazardIds(nextMyIds);
          localStorage.setItem('myHazardIds', JSON.stringify(nextMyIds));
          showToast('🎉 新しい危険をみんなに知らせたよ！');
          handleCancelEdit();
          setMobileTab('map');
          fetchHazards();
        } else {
          showToast('⚠️ 危険情報の登録にしっぱいしたよ');
        }
      }
    } catch (err) {
      console.error('Error saving hazard:', err);
      showToast('⚠️ つうしんに しっぱいしたよ。保存できませんでした');
    }
  };

  // 解決済み（削除）
  const handleDeleteHazard = async (id: number) => {
    if (!window.confirm('この危険情報を「かいけつ済み」として削除しますか？')) return;
    try {
      const res = await fetch(`${API_BASE}/api/hazards/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('👏 危険がかいけつしたよ！');
        fetchHazards();
      } else {
        showToast('⚠️ 削除にしっぱいしたよ');
      }
    } catch {
      showToast('⚠️ つうしんに しっぱいしたよ。削除できませんでした');
    }
  };

  // コメント追加
  const handleAddComment = async (hazardId: number) => {
    const text = commentInputs[hazardId]?.trim();
    if (!text) return;
    try {
      const res = await fetch(`${API_BASE}/api/hazards/${hazardId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      if (res.ok) {
        const newComment = await res.json();
        setHazards(prev => prev.map(h => {
          if (h.id === hazardId) {
            return {
              ...h,
              comments: [...(h.comments || []), newComment]
            };
          }
          return h;
        }));
        setCommentInputs(prev => ({ ...prev, [hazardId]: '' }));
        showToast('💬 コメントを投稿したよ！');
      } else {
        showToast('⚠️ コメント投稿にしっぱいしたよ');
      }
    } catch {
      showToast('⚠️ つうしんに しっぱいしたよ。コメントを送信できませんでした');
    }
  };

  // AIあんぜんアドバイス
  const fetchAiAdvice = async (h: EnhancedHazard) => {
    setAiAdviceMap(prev => ({
      ...prev,
      [h.id]: { advice: '', loading: true }
    }));

    try {
      const res = await fetch(`${API_BASE}/api/ai/advice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: h.type,
          description: h.description,
          dangerLevel: h.level || h.dangerLevel || 3
        })
      });
      if (res.ok) {
        const data = await res.json();
        const adviceText = data.forKids || data.advice || '気をつけて通りましょう。周りをよく見てね！';
        setAiAdviceMap(prev => ({
          ...prev,
          [h.id]: { advice: adviceText, loading: false }
        }));
      } else {
        setAiAdviceMap(prev => ({
          ...prev,
          [h.id]: { advice: '気をつけて通りましょう。周りをよく見てね！', loading: false }
        }));
      }
    } catch {
      setAiAdviceMap(prev => ({
        ...prev,
        [h.id]: { advice: '気をつけて通りましょう。周りをよく見てね！', loading: false }
      }));
    }
  };

  // 最寄り避難所 / AED 案内
  const handleFindNearby = async (type: 'Shelter' | 'AED') => {
    const center = userPos || mapCenter;
    try {
      const res = await fetch(`${API_BASE}/api/hazards/nearby?lat=${center[0]}&lng=${center[1]}&type=${type}&limit=1`);
      if (res.ok) {
        const data = await res.json();
        if (data.hazards && data.hazards.length > 0) {
          const nearest = data.hazards[0];
          setGuideRoute({
            target: nearest,
            polyline: [center, [nearest.lat, nearest.lng]]
          });
          setMapCenter([nearest.lat, nearest.lng]);
          setZoomLevel(16);
          setMobileTab('map');
          showToast(`📍 一番ちかい【${type === 'Shelter' ? 'ひなんじょ' : 'AED'}】まで約${nearest.distanceMeters}m (歩いて${nearest.walkTimeMinutes}分) です！`);
        } else {
          showToast(`近くに${type === 'Shelter' ? 'ひなんじょ' : 'AED'}が見つかりませんでした`);
        }
      }
    } catch {
      showToast('⚠️ 検索に失敗しました');
    }
  };

  // フィードバック送信
  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingFeedback(true);
    const payload = {
      role: feedbackRole,
      rating: feedbackRole === 'child' ? feedbackRating : parentRating,
      comment: feedbackRole === 'child' ? feedbackText : parentComment
    };

    try {
      const res = await fetch(`${API_BASE}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        showToast('💌 ご意見を送ってくれてありがとう！✨');
        setIsFeedbackOpen(false);
        setFeedbackText('');
        setParentComment('');
      }
    } catch {
      showToast('⚠️ 送信に失敗しました');
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  // 現在地アイコン生成
  const currentLocationIcon = useMemo(() => {
    const currentAvatar = AVATAR_OPTIONS.find(a => a.id === avatar) || AVATAR_OPTIONS[0];
    const rotateStyle = heading !== null ? `transform: rotate(${heading}deg);` : '';
    const movingClass = isMoving ? 'walking-animation' : '';

    return L.divIcon({
      className: 'current-user-icon',
      html: `
        <div style="position: relative; display: flex; flex-direction: column; align-items: center;">
          <div style="position: absolute; top: -18px; background: ${currentAvatar.color}; color: white; font-size: 10px; font-weight: bold; padding: 1px 6px; border-radius: 10px; border: 2px solid white; white-space: nowrap; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">
            いまここ
          </div>
          <div class="${movingClass}" style="background: white; border: 3px solid ${currentAvatar.color}; width: 38px; height: 38px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 20px; box-shadow: 0 4px 10px rgba(0,0,0,0.35); ${rotateStyle}">
            ${currentAvatar.emoji}
          </div>
        </div>
      `,
      iconSize: [38, 48],
      iconAnchor: [19, 48]
    });
  }, [avatar, heading, isMoving]);

  return (
    <div className="app-shell">
      
      {/* 📶 PWA更新・オフライン・インストール案内バナー */}
      <PwaBanner onNotify={showToast} />

      {/* 🌟 ヘッダー */}
      <header className="app-header">
        <div className="app-header-brand">
          <span className="app-header-icon">🗺️</span>
          <div>
            <h1 className="app-header-title">
              みんなの あんぜんマップ
            </h1>
            <span className="app-header-subtitle">こどもと まちの あんぜんを まもる</span>
          </div>
        </div>

        <div className="header-actions">
          {/* 📲 PWAインストールボタン (インストール可能な場合に表示) */}
          <PwaInstallButton onNotify={showToast} />
          {/* 🔥 ヒートマップ切り替えボタン */}
          <button
            className="header-action-btn"
            onClick={() => {
              setShowHeatmap(prev => !prev);
              showToast(showHeatmap ? 'ヒートマップをOFFにしました' : '🔥 あぶないエリアのヒートマップを表示中！');
            }}
            style={{
              background: showHeatmap ? '#E74C3C' : 'white',
              color: showHeatmap ? 'white' : '#C0392B',
              border: showHeatmap ? 'none' : '2px solid #E74C3C',
              fontWeight: 900,
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              transition: 'all 0.2s ease'
            }}
          >
            <span>🔥</span>
            <span>{showHeatmap ? 'ヒートマップON' : 'ヒートマップOFF'}</span>
          </button>

          <button
            className="header-action-btn"
            onClick={() => setIsAvatarModalOpen(true)}
            style={{
              background: 'white',
              color: '#2C3E50',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem'
            }}
          >
            <span>{AVATAR_OPTIONS.find(a => a.id === avatar)?.emoji || '👦'}</span>
            <span>アバター</span>
          </button>

          <button
            className="header-action-btn"
            onClick={toggleSimulation}
            style={{
              background: isSimulating ? '#2ECC71' : '#FFF3E0',
              color: isSimulating ? 'white' : '#E67E22',
              border: 'none'
            }}
          >
            {isSimulating ? '🚶 おさんぽ中' : '🚶 おさんぽ体験'}
          </button>

          <button
            className="header-action-btn"
            onClick={() => handleFindNearby('Shelter')}
            style={{
              background: '#2ECC71',
              color: 'white',
              border: 'none'
            }}
          >
            🏫 ひなんじょ
          </button>

          <button
            className="header-action-btn"
            onClick={() => handleFindNearby('AED')}
            style={{
              background: '#E67E22',
              color: 'white',
              border: 'none'
            }}
          >
            💓 AED
          </button>

          <button
            className="header-action-btn"
            onClick={() => setIsFeedbackOpen(true)}
            style={{
              background: '#3498DB',
              color: 'white',
              border: 'none'
            }}
          >
            💌 ご意見
          </button>
        </div>
      </header>

      {/* 🏷️ 危険カテゴリ絞り込みフィルターバー */}
      <div className="filter-bar">
        <span style={{ fontSize: '0.85rem', fontWeight: 900, color: '#D35400', display: 'flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
          <span>🔍</span>
          <span className="filter-label-text">しぼりこみ:</span>
        </span>

        {/* ぜんぶボタン */}
        <button
          className="filter-btn"
          onClick={() => setSelectedCategory('ALL')}
          style={{
            padding: '0.4rem 0.9rem',
            borderRadius: '25px',
            border: selectedCategory === 'ALL' ? '2px solid #E74C3C' : '1px solid #DDD',
            fontWeight: 900,
            fontSize: '0.85rem',
            cursor: 'pointer',
            backgroundColor: selectedCategory === 'ALL' ? '#FF6B6B' : 'white',
            color: selectedCategory === 'ALL' ? 'white' : '#555',
            boxShadow: selectedCategory === 'ALL' ? '0 3px 8px rgba(255, 107, 107, 0.35)' : '0 2px 4px rgba(0,0,0,0.06)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.3rem',
            transition: 'all 0.15s ease'
          }}
        >
          {selectedCategory === 'ALL' && <span>✓</span>}
          <span>ぜんぶ</span>
          <span style={{
            background: selectedCategory === 'ALL' ? 'rgba(255,255,255,0.3)' : '#ECEFF1',
            color: selectedCategory === 'ALL' ? 'white' : '#546E7A',
            padding: '1px 6px',
            borderRadius: '10px',
            fontSize: '0.75rem',
            fontWeight: 'bold'
          }}>
            {categoryCounts.ALL || 0}
          </span>
        </button>

        {/* 各カテゴリボタン */}
        {Object.entries(typeLabels).map(([typeKey, label]) => {
          const count = categoryCounts[typeKey] || 0;
          const isSelected = selectedCategory === typeKey;
          const col = typeColors[typeKey] || { bg: '#9B59B6', text: 'white', shadow: '#8E44AD' };
          return (
            <button
              key={typeKey}
              className="filter-btn"
              onClick={() => setSelectedCategory(typeKey)}
              style={{
                padding: '0.4rem 0.9rem',
                borderRadius: '25px',
                border: isSelected ? `2px solid ${col.shadow}` : '1px solid #DDD',
                fontWeight: 900,
                fontSize: '0.85rem',
                cursor: 'pointer',
                backgroundColor: isSelected ? col.bg : 'white',
                color: isSelected ? col.text : '#444',
                boxShadow: isSelected ? `0 3px 8px rgba(0,0,0,0.25)` : '0 2px 4px rgba(0,0,0,0.06)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.3rem',
                transition: 'all 0.15s ease'
              }}
            >
              {isSelected && <span>✓</span>}
              <span>{label}</span>
              <span style={{
                background: isSelected ? 'rgba(255,255,255,0.3)' : '#ECEFF1',
                color: isSelected ? 'white' : '#546E7A',
                padding: '1px 6px',
                borderRadius: '10px',
                fontSize: '0.75rem',
                fontWeight: 'bold'
              }}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 📦 メインコンテンツ（PC: 2カラム / スマホ: タブ切り替え） */}
      <div className="app-main" data-mobile-tab={mobileTab}>
        
        {/* 📋 左側サイドバー（投稿フォーム ＆ リスト） */}
        <aside className="app-sidebar">
          
          {/* 📝 投稿フォーム */}
          <div className="sidebar-form-section" style={{
            backgroundColor: 'white',
            padding: '1rem',
            borderRadius: '16px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
            marginBottom: '1.2rem'
          }}>
            <h2 style={{ margin: '0 0 0.8rem 0', fontSize: '1.1rem', color: '#FF6B6B', fontWeight: 900 }}>
              {editingHazard ? 'ほうこくを なおす' : 'あぶないよ！をおしえる'}
            </h2>

            <form onSubmit={handleSubmit}>
              {/* カテゴリ選択 */}
              <div style={{ marginBottom: '0.8rem' }}>
                <label htmlFor="hazard-type" style={{ display: 'block', fontWeight: 'bold', fontSize: '0.85rem', marginBottom: '0.3rem', color: '#2C3E50' }}>
                  なにが あぶない？
                </label>
                <select
                  id="hazard-type"
                  value={formType}
                  onChange={(e) => setFormType(e.target.value)}
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #CCC', fontSize: '0.85rem' }}
                >
                  <option value="Traffic">くるま・こうつう 🚗</option>
                  <option value="Crime">ぼうはん・ふしんしゃ 👮</option>
                  <option value="Disaster">じしん・かじ 🌊</option>
                  <option value="Lighting">くらみち・でんき 🌙</option>
                  <option value="Shelter">ひなんじょ 🏫</option>
                  <option value="AED">AED・きゅうきゅう 💓</option>
                  <option value="ChildSafety">こどもあんしんスポット 🏠</option>
                  <option value="Other">そのほか 🐾</option>
                </select>
              </div>

              {/* 説明文 */}
              <div style={{ marginBottom: '0.8rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                  <label htmlFor="hazard-desc" style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#2C3E50' }}>
                    どこが あぶない？
                  </label>
                  <button
                    type="button"
                    onClick={handleAiAutoTag}
                    disabled={isAiAnalyzing}
                    style={{
                      background: '#9B59B6',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.2rem 0.5rem',
                      fontSize: '0.75rem',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {isAiAnalyzing ? 'AI判定中...' : '✨ AI判定'}
                  </button>
                </div>
                <textarea
                  id="hazard-desc"
                  required
                  rows={2}
                  placeholder="れい：みちが くらい、くるまが おおい"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #CCC', fontSize: '0.85rem', boxSizing: 'border-box' }}
                />
              </div>

              {/* 危険度 Lv (1〜5) */}
              <div style={{ marginBottom: '0.8rem' }}>
                <label style={{ display: 'block', fontWeight: 'bold', fontSize: '0.85rem', marginBottom: '0.3rem', color: '#2C3E50' }}>
                  あぶなさ (危険度): <span style={{ color: formLevel >= 4 ? '#E74C3C' : '#F39C12', fontWeight: 900 }}>Lv.{formLevel}</span>
                </label>
                <input
                  type="range"
                  min="1"
                  max="5"
                  value={formLevel}
                  onChange={(e) => setFormLevel(parseInt(e.target.value))}
                  style={{ width: '100%' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#7F8C8D' }}>
                  <span>Lv.1 (すこし注意)</span>
                  <span>Lv.3 (ふつう)</span>
                  <span>Lv.5 (とても危険！)</span>
                </div>

                {/* 📌 ピンの見た目プレビュー */}
                <div style={{
                  marginTop: '0.5rem',
                  padding: '0.5rem 0.7rem',
                  background: '#F0F4F8',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  border: '1px solid #D6E4EC'
                }}>
                  <span style={{ fontSize: '0.75rem', color: '#546E7A', fontWeight: 'bold' }}>
                    ピンの大きさ見本:
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <div
                      className={formLevel === 5 ? 'alert-marker' : (formLevel === 4 ? 'pulse-marker' : '')}
                      style={{
                        backgroundColor: (typeColors[formType] || typeColors.Other).bg,
                        width: `${[24, 30, 38, 48, 58][formLevel - 1]}px`,
                        height: `${[24, 30, 38, 48, 58][formLevel - 1]}px`,
                        borderRadius: '50%',
                        border: '3px solid white',
                        boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: `${[12, 15, 20, 25, 30][formLevel - 1]}px`,
                        transition: 'all 0.2s ease'
                      }}
                    >
                      {({
                        Traffic: '🚗', Crime: '👮', Disaster: '🌊', Lighting: '🌙',
                        Shelter: '🏫', AED: '💓', ChildSafety: '🏠', Other: '🐾'
                      } as Record<string, string>)[formType] || '🐾'}
                    </div>
                    <span style={{ fontSize: '0.75rem', fontWeight: 'bold', color: formLevel >= 4 ? '#E74C3C' : '#2C3E50' }}>
                      Lv.{formLevel} ({[24, 30, 38, 48, 58][formLevel - 1]}px)
                    </span>
                  </div>
                </div>
              </div>

              {/* 写真選択（カメラ直接起動 & アルバム選択） */}
              <div style={{ marginBottom: '0.8rem' }}>
                <label style={{ display: 'block', fontWeight: 'bold', fontSize: '0.85rem', marginBottom: '0.3rem', color: '#2C3E50' }}>
                  しゃしん
                </label>

                {/* 隠しカメラ用インプット (背面カメラ直接起動) */}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  ref={cameraInputRef}
                  onChange={handleImageChange}
                  style={{ display: 'none' }}
                />

                {/* 隠しアルバム選択用インプット */}
                <input
                  type="file"
                  accept="image/*"
                  ref={fileInputRef}
                  onChange={handleImageChange}
                  style={{ display: 'none' }}
                />

                {/* モバイル実機で使いやすい撮影・選択ボタン */}
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.4rem' }}>
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    style={{
                      flex: 1,
                      padding: '0.45rem',
                      background: '#EBF5FB',
                      color: '#2980B9',
                      border: '1px solid #AED6F1',
                      borderRadius: '10px',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.3rem'
                    }}
                  >
                    <span>📷</span>
                    <span>カメラでとる</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      flex: 1,
                      padding: '0.45rem',
                      background: '#F4F6F6',
                      color: '#546E7A',
                      border: '1px solid #CFD8DC',
                      borderRadius: '10px',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.3rem'
                    }}
                  >
                    <span>🖼️</span>
                    <span>写真からえらぶ</span>
                  </button>
                </div>

                {/* 通常のファイルインプット（テスト・PC互換用） */}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  style={{ fontSize: '0.8rem', width: '100%', display: imagePreview ? 'none' : 'block' }}
                />

                {imagePreview && (
                  <div style={{ marginTop: '0.4rem', position: 'relative', display: 'inline-block' }}>
                    <img src={imagePreview} alt="プレビュー" style={{ maxHeight: '80px', borderRadius: '8px', border: '2px solid #DDD' }} />
                    <button
                      type="button"
                      onClick={() => { setFormImage(null); setImagePreview(null); }}
                      style={{
                        position: 'absolute',
                        top: '-8px',
                        right: '-8px',
                        background: '#E74C3C',
                        color: 'white',
                        border: 'none',
                        borderRadius: '50%',
                        width: '22px',
                        height: '22px',
                        fontSize: '12px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                      }}
                      title="しゃしんを消す"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>

              {/* 座標選択ガイド */}
              <div style={{ marginBottom: '0.8rem', fontSize: '0.8rem', color: selectedPos ? '#2ECC71' : '#E67E22', fontWeight: 'bold' }}>
                <div>
                  {selectedPos ? `📍 ばしょ選択済み (${selectedPos[0].toFixed(4)}, ${selectedPos[1].toFixed(4)})` : '👉 ちずを おして ばしょを えらんでね！'}
                </div>
                <button
                  type="button"
                  className="mobile-pick-map-btn"
                  onClick={() => {
                    setMobileTab('map');
                    showToast('🗺️ ちずの すきな ばしょを タップしてね！');
                  }}
                >
                  🗺️ {selectedPos ? 'ちずで ばしょを えらびなおす' : 'ちずで ばしょを えらぶ'}
                </button>
              </div>

              {/* 送信・キャンセルボタン */}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                {editingHazard && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    style={{ flex: 1, padding: '0.5rem', borderRadius: '15px', border: 'none', background: '#ECEFF1', color: '#546E7A', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    やめる
                  </button>
                )}
                <button
                  type="submit"
                  style={{
                    flex: 2,
                    padding: '0.5rem',
                    borderRadius: '15px',
                    border: 'none',
                    background: editingHazard ? '#F39C12' : '#FF6B6B',
                    color: 'white',
                    fontWeight: 900,
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                    boxShadow: '0 3px 6px rgba(0,0,0,0.15)'
                  }}
                >
                  {editingHazard ? 'なおす！' : 'ほうこくする！'}
                </button>
              </div>
            </form>
          </div>

          {/* 📋 危険箇所一覧リスト */}
          <div className="sidebar-list-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', color: '#2C3E50', fontWeight: 900 }}>
                危険箇所一覧 ({filteredHazards.length}件)
              </h3>
              {selectedCategory !== 'ALL' && (
                <button
                  onClick={() => setSelectedCategory('ALL')}
                  style={{
                    background: '#ECEFF1',
                    border: 'none',
                    borderRadius: '12px',
                    padding: '2px 8px',
                    fontSize: '0.75rem',
                    color: '#546E7A',
                    cursor: 'pointer',
                    fontWeight: 'bold'
                  }}
                >
                  ✕ 全て表示
                </button>
              )}
            </div>

            {selectedCategory !== 'ALL' && (
              <div style={{
                background: '#FFF3E0',
                padding: '0.4rem 0.6rem',
                borderRadius: '8px',
                fontSize: '0.75rem',
                color: '#E67E22',
                fontWeight: 'bold',
                marginBottom: '0.6rem'
              }}>
                🔍 【{typeLabels[selectedCategory] || selectedCategory}】で絞り込み中
              </div>
            )}

            {filteredHazards.length === 0 ? (
              <div style={{
                backgroundColor: 'white',
                padding: '1.5rem 1rem',
                borderRadius: '12px',
                textAlign: 'center',
                color: '#7F8C8D',
                boxShadow: '0 2px 6px rgba(0,0,0,0.05)'
              }}>
                <span style={{ fontSize: '2rem', display: 'block', marginBottom: '0.4rem' }}>🎉</span>
                <strong style={{ fontSize: '0.9rem', color: '#2ECC71' }}>あんしんだね！</strong>
                <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.8rem' }}>
                  このカテゴリの危険箇所は<br />まだ報告されていません 😊
                </p>
              </div>
            ) : (
              <div className="hazard-cards-grid" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {filteredHazards.map(h => {
                const isMine = isMyHazard(h.id);
                const col = typeColors[h.type] || typeColors.Other;
                const level = h.level || h.dangerLevel || 3;
                return (
                  <div
                    key={h.id}
                    id={`hazard-${h.id}`}
                    style={{
                      backgroundColor: 'white',
                      padding: '0.8rem',
                      borderRadius: '12px',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.05)',
                      borderLeft: `5px solid ${col.bg}`
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: col.bg }}>
                        {typeLabels[h.type] || h.type}
                      </span>
                      <div style={{ display: 'flex', gap: '0.3rem', alignItems: 'center' }}>
                        <span style={{ background: level >= 4 ? '#E74C3C' : '#F39C12', color: 'white', padding: '1px 5px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                          Lv.{level}
                        </span>
                        {isMine && (
                          <span style={{ background: '#F1C40F', color: '#2C3E50', padding: '1px 5px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 'bold' }}>
                            じぶん
                          </span>
                        )}
                      </div>
                    </div>

                    <p style={{ margin: '0.3rem 0', fontSize: '0.85rem', color: '#333' }}>
                      {h.description}
                    </p>

                    {h.imageUrl && (
                      <img
                        src={resolveImageUrl(h.imageUrl)}
                        alt="写真"
                        style={{ width: '100%', maxHeight: '100px', objectFit: 'cover', borderRadius: '6px', margin: '0.3rem 0' }}
                      />
                    )}

                    {/* コメント一覧 */}
                    {h.comments && h.comments.length > 0 && (
                      <div style={{ marginTop: '0.4rem', borderTop: '1px dotted #EEE', paddingTop: '0.3rem', fontSize: '0.75rem', color: '#555' }}>
                        {h.comments.map(c => (
                          <div key={c.id}>
                            💬 <span>{c.text}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* コメント入力 */}
                    <div style={{ display: 'flex', gap: '0.3rem', marginTop: '0.4rem' }}>
                      <input
                        type="text"
                        placeholder="ありがとう！など..."
                        value={commentInputs[h.id] || ''}
                        onChange={(e) => setCommentInputs(prev => ({ ...prev, [h.id]: e.target.value }))}
                        style={{ flex: 1, minWidth: 0, padding: '0.3rem', fontSize: '0.75rem', borderRadius: '6px', border: '1px solid #DDD' }}
                      />
                      <button
                        onClick={() => handleAddComment(h.id)}
                        style={{ padding: '0.3rem 0.6rem', background: '#3498DB', color: 'white', border: 'none', borderRadius: '6px', fontSize: '0.75rem', cursor: 'pointer', whiteSpace: 'nowrap' }}
                      >
                        おくる
                      </button>
                    </div>

                    {/* 自分の投稿用のボタン */}
                    {isMine && (
                      <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.5rem' }}>
                        <button
                          onClick={() => handleStartEdit(h)}
                          style={{ flex: 1, padding: '0.3rem', background: '#F39C12', color: 'white', border: 'none', borderRadius: '6px', fontSize: '0.75rem', cursor: 'pointer' }}
                        >
                          なおす📝
                        </button>
                        <button
                          onClick={() => handleDeleteHazard(h.id)}
                          style={{ flex: 1, padding: '0.3rem', background: '#E74C3C', color: 'white', border: 'none', borderRadius: '6px', fontSize: '0.75rem', cursor: 'pointer' }}
                        >
                          かいけつ✨
                        </button>
                      </div>
                    )}

                    {/* モバイルで地図へ移動ボタン */}
                    {isCompactViewport() && (
                      <button
                        type="button"
                        onClick={() => {
                          setMapCenter([h.lat, h.lng]);
                          setZoomLevel(17);
                          setMobileTab('map');
                        }}
                        style={{
                          width: '100%',
                          marginTop: '0.5rem',
                          padding: '0.4rem',
                          background: '#EBF5FB',
                          color: '#2980B9',
                          border: '1px solid #AED6F1',
                          borderRadius: '8px',
                          fontSize: '0.75rem',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        📍 ちずでここを見る
                      </button>
                    )}
                  </div>
                );
              })}
              </div>
            )}
          </div>
        </aside>

        {/* 🗺️ 右側マップエリア */}
        <div className="app-map-area">
          <MapContainer
            center={TENDO_POS}
            zoom={zoomLevel}
            minZoom={2}
            maxBounds={WORLD_BOUNDS}
            maxBoundsViscosity={1.0}
            worldCopyJump={false}
            style={{ height: '100%', width: '100%' }}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              noWrap={true}
              bounds={WORLD_BOUNDS}
            />

            <MapUpdater center={mapCenter} zoom={zoomLevel} />
            <MapResizer trigger={mobileTab} />
            <MapClickHandler onMapClick={handleMapClick} />

            {/* 🔥 ヒートマップレイヤー (危険度に応じた多重サーマルグラデーションサークル) */}
            {showHeatmap && filteredHazards.map(h => {
              const level = h.level || h.dangerLevel || 3;
              if (level >= 5) {
                return (
                  <React.Fragment key={`heat-${h.id}`}>
                    <Circle center={[h.lat, h.lng]} radius={100} pathOptions={{ stroke: false, fillColor: '#FF1744', fillOpacity: 0.12 }} />
                    <Circle center={[h.lat, h.lng]} radius={60} pathOptions={{ stroke: false, fillColor: '#FF5252', fillOpacity: 0.28 }} />
                    <Circle center={[h.lat, h.lng]} radius={30} pathOptions={{ stroke: false, fillColor: '#D50000', fillOpacity: 0.55 }} />
                  </React.Fragment>
                );
              } else if (level >= 4) {
                return (
                  <React.Fragment key={`heat-${h.id}`}>
                    <Circle center={[h.lat, h.lng]} radius={75} pathOptions={{ stroke: false, fillColor: '#FF9100', fillOpacity: 0.15 }} />
                    <Circle center={[h.lat, h.lng]} radius={40} pathOptions={{ stroke: false, fillColor: '#FF5722', fillOpacity: 0.35 }} />
                  </React.Fragment>
                );
              } else if (level === 3) {
                return (
                  <React.Fragment key={`heat-${h.id}`}>
                    <Circle center={[h.lat, h.lng]} radius={50} pathOptions={{ stroke: false, fillColor: '#FFEA00', fillOpacity: 0.18 }} />
                    <Circle center={[h.lat, h.lng]} radius={25} pathOptions={{ stroke: false, fillColor: '#FFC107', fillOpacity: 0.30 }} />
                  </React.Fragment>
                );
              } else if (level === 2) {
                return (
                  <Circle key={`heat-${h.id}`} center={[h.lat, h.lng]} radius={35} pathOptions={{ stroke: false, fillColor: '#81C784', fillOpacity: 0.18 }} />
                );
              } else {
                return (
                  <Circle key={`heat-${h.id}`} center={[h.lat, h.lng]} radius={25} pathOptions={{ stroke: false, fillColor: '#4CAF50', fillOpacity: 0.14 }} />
                );
              }
            })}

            {/* クリック選択位置のピン */}
            {selectedPos && (
              <Marker
                position={selectedPos}
                icon={L.divIcon({
                  className: 'selected-pos-icon',
                  html: '<div style="font-size: 26px; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.4));">📍</div>',
                  iconSize: [26, 26],
                  iconAnchor: [13, 26]
                })}
              />
            )}

            {/* 現在地ピン */}
            {userPos && (
              <Marker position={userPos} icon={currentLocationIcon}>
                <Popup>
                  <div style={{ textAlign: 'center' }}>
                    <strong>📍 いまいるばしょ</strong>
                    <br />
                    <button
                      onClick={() => setAsHome(userPos[0], userPos[1])}
                      style={{
                        marginTop: '0.4rem',
                        padding: '0.3rem 0.6rem',
                        background: '#2C3E50',
                        color: 'white',
                        border: 'none',
                        borderRadius: '10px',
                        cursor: 'pointer',
                        fontSize: '0.8rem'
                      }}
                    >
                      🏠 ここを「いつものばしょ」にする
                    </button>
                  </div>
                </Popup>
              </Marker>
            )}

            {/* 自宅ピン */}
            {homePos && (
              <Marker position={homePos} icon={getHomeIcon()}>
                <Popup>
                  <div style={{ textAlign: 'center' }}>
                    <strong>🏠 いつものばしょ（じたく）</strong>
                  </div>
                </Popup>
              </Marker>
            )}

            {/* 案内ルート線 */}
            {guideRoute && (
              <Polyline
                positions={guideRoute.polyline}
                pathOptions={{ color: '#E74C3C', weight: 4, dashArray: '8, 8' }}
              />
            )}

            {/* ハザードマーカー一覧（危険度Lvに応じた動的サイズピン） */}
            {filteredHazards.map(h => {
              const isMine = isMyHazard(h.id);
              const level = h.level || h.dangerLevel || 3;
              const marker = getMarkerIcon(h.type, isMine, level);
              const adviceState = aiAdviceMap[h.id];

              return (
                <Marker key={h.id} position={[h.lat, h.lng]} icon={marker}>
                  <Popup>
                    <div style={{ minWidth: '220px', maxWidth: '300px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                        <span style={{
                          backgroundColor: (typeColors[h.type] || typeColors.Other).bg,
                          color: (typeColors[h.type] || typeColors.Other).text,
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontSize: '0.8rem',
                          fontWeight: 'bold'
                        }}>
                          {typeLabels[h.type] || h.type}
                        </span>
                        <span style={{
                          backgroundColor: level >= 4 ? '#E74C3C' : '#F39C12',
                          color: 'white',
                          padding: '2px 6px',
                          borderRadius: '10px',
                          fontSize: '0.75rem',
                          fontWeight: 'bold'
                        }}>
                          きけん度 Lv.{level}
                        </span>
                      </div>

                      <p style={{ margin: '0.4rem 0', fontSize: '0.95rem', color: '#2C3E50', lineHeight: 1.4 }}>
                        {h.description}
                      </p>

                      {h.imageUrl && (
                        <div style={{ margin: '0.4rem 0' }}>
                          <img
                            src={resolveImageUrl(h.imageUrl)}
                            alt="危険箇所の写真"
                            style={{ width: '100%', maxHeight: '140px', objectFit: 'cover', borderRadius: '8px' }}
                          />
                        </div>
                      )}

                      {/* AIあんぜんアドバイス */}
                      <div style={{ marginTop: '0.6rem', borderTop: '1px dashed #E0E0E0', paddingTop: '0.4rem' }}>
                        {adviceState?.advice ? (
                          <div style={{ background: '#E8F8F5', padding: '0.5rem', borderRadius: '8px', fontSize: '0.85rem', color: '#16A085' }}>
                            <strong>🤖 AIあんぜんアドバイス:</strong>
                            <p style={{ margin: '0.2rem 0 0 0' }}>{adviceState.advice}</p>
                          </div>
                        ) : (
                          <button
                            onClick={() => fetchAiAdvice(h)}
                            disabled={adviceState?.loading}
                            style={{
                              width: '100%',
                              padding: '0.3rem',
                              background: '#1ABC9C',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              fontSize: '0.8rem',
                              fontWeight: 'bold',
                              cursor: 'pointer'
                            }}
                          >
                            {adviceState?.loading ? '✨ AIがアドバイス考え中...' : '🤖 AIあんぜんアドバイスを聞く'}
                          </button>
                        )}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>

          {/* 🗺️ マップのみかた凡例 (Legend: ヒートマップ & ピンサイズ) */}
          {isLegendOpen ? (
            <div className="map-legend-card">
              <div style={{ fontWeight: 900, marginBottom: '0.4rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.3rem', color: '#D35400' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                  <span>🗺️</span>
                  <span>マップのみかた</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsLegendOpen(false)}
                  aria-label="凡例をとじる"
                  style={{
                    background: '#FFF3E0',
                    border: 'none',
                    borderRadius: '50%',
                    width: '22px',
                    height: '22px',
                    fontSize: '0.75rem',
                    fontWeight: 'bold',
                    color: '#D35400',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  ✕
                </button>
              </div>

              {/* 📌 ピンの大きさガイド */}
              <div style={{ marginBottom: showHeatmap ? '0.5rem' : '0', borderBottom: showHeatmap ? '1px dashed #DDD' : 'none', paddingBottom: showHeatmap ? '0.4rem' : '0' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 'bold', color: '#555', marginBottom: '0.2rem' }}>
                  📌 危険度とピンの大きさ:
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.2rem', marginTop: '0.3rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                    <div style={{ width: '16px', height: '16px', borderRadius: '50%', background: '#7F8C8D', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: '8px', fontWeight: 'bold' }}>1</div>
                    <span style={{ fontSize: '0.65rem', color: '#666' }}>Lv.1(小)</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                    <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: '#F39C12', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: '9px', fontWeight: 'bold' }}>3</div>
                    <span style={{ fontSize: '0.65rem', color: '#666' }}>Lv.3(中)</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                    <div style={{ width: '26px', height: '26px', borderRadius: '50%', background: '#E74C3C', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: '10px', fontWeight: 'bold', border: '2px solid #C0392B' }}>5</div>
                    <span style={{ fontSize: '0.65rem', color: '#E74C3C', fontWeight: 'bold' }}>Lv.5(特大)</span>
                  </div>
                </div>
              </div>

              {/* 🔥 ヒートマップ凡例 (表示中のみ) */}
              {showHeatmap && (
                <div style={{ fontSize: '0.72rem' }}>
                  <div style={{ fontWeight: 'bold', color: '#C0392B', marginBottom: '0.2rem', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                    <span>🔥</span>
                    <span>ヒートマップ熱量:</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#D50000', display: 'inline-block' }}></span>
                      <span style={{ color: '#D50000', fontWeight: 'bold' }}>超危険 (Lv.5 / 赤)</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#FF9100', display: 'inline-block' }}></span>
                      <span style={{ color: '#E65100' }}>危険 (Lv.4 / 橙)</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#FFC107', display: 'inline-block' }}></span>
                      <span style={{ color: '#F57F17' }}>注意 (Lv.3 / 黄)</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#81C784', display: 'inline-block' }}></span>
                      <span style={{ color: '#2E7D32' }}>軽度 (Lv.1〜2 / 緑)</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="map-legend-toggle-btn"
              onClick={() => setIsLegendOpen(true)}
            >
              <span>🗺️</span>
              <span>みかた</span>
            </button>
          )}

          {/* 📍 スマホ用：地図タップで場所を選んだ時の報告ショートカットバー */}
          {selectedPos && (
            <div className="mobile-selected-pos-bar">
              <span style={{ fontSize: '0.78rem', fontWeight: 900, color: '#27AE60' }}>
                📍 ばしょを えらんだよ！
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <button
                  type="button"
                  onClick={() => setMobileTab('form')}
                  style={{
                    background: '#FF6B6B',
                    color: 'white',
                    border: 'none',
                    borderRadius: '14px',
                    padding: '0.35rem 0.65rem',
                    fontSize: '0.78rem',
                    fontWeight: 900,
                    cursor: 'pointer'
                  }}
                >
                  📝 ここに ほうこく！
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPos(null)}
                  aria-label="選択をとりけす"
                  style={{
                    background: '#ECEFF1',
                    color: '#546E7A',
                    border: 'none',
                    borderRadius: '50%',
                    width: '26px',
                    height: '26px',
                    fontSize: '0.75rem',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* クイック操作ボタン */}
          <div className="map-quick-actions">
            {userPos && (
              <button
                className="map-quick-btn"
                onClick={() => { setMapCenter(userPos); setZoomLevel(16); }}
                title="いまのばしょに移動"
                style={{ border: '2px solid #3498DB' }}
              >
                📍
              </button>
            )}

            {homePos && (
              <button
                className="map-quick-btn"
                onClick={() => { setMapCenter(homePos); setZoomLevel(16); }}
                title="いつものばしょ（自宅）に移動"
                style={{ border: '2px solid #2C3E50' }}
              >
                🏠
              </button>
            )}

            <button
              className="map-quick-btn"
              onClick={() => { setMapCenter(TENDO_POS); setZoomLevel(15); }}
              title="天童市役所に移動"
              style={{ border: '2px solid #FF6B6B' }}
            >
              🌸
            </button>
          </div>
        </div>
      </div>

      {/* 📱 スマホ用ボトムナビゲーション */}
      <nav className="mobile-tab-bar" aria-label="スマホ切り替えメニュー">
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'map' ? 'active' : ''}`}
          onClick={() => setMobileTab('map')}
        >
          <span className="mobile-tab-icon">🗺️</span>
          <span>ちず</span>
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'form' ? 'active' : ''}`}
          onClick={() => setMobileTab('form')}
        >
          <span className="mobile-tab-icon">📝</span>
          <span>{editingHazard ? 'なおす' : 'ほうこく'}</span>
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${mobileTab === 'list' ? 'active' : ''}`}
          onClick={() => setMobileTab('list')}
        >
          <span className="mobile-tab-icon">📋</span>
          <span>いちらん ({filteredHazards.length})</span>
        </button>
      </nav>

      {/* 🎭 アバター選択モーダル */}
      {isAvatarModalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000,
          padding: '1rem'
        }}>
          <div className="modal-responsive" style={{ background: 'white', borderRadius: '20px', padding: '1.25rem', width: '100%', maxWidth: '380px', maxHeight: '90dvh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 1rem 0', textAlign: 'center', color: '#2C3E50' }}>
              👤 おすきなアバターをえらんでね！
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.8rem' }}>
              {AVATAR_OPTIONS.map(a => (
                <button
                  key={a.id}
                  onClick={() => { setAvatar(a.id); setIsAvatarModalOpen(false); showToast(`アバターを【${a.label}】にしたよ！`); }}
                  style={{
                    padding: '0.8rem 0.4rem',
                    borderRadius: '12px',
                    border: avatar === a.id ? `3px solid ${a.color}` : '1px solid #DDD',
                    background: avatar === a.id ? '#F0F9FF' : 'white',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <span style={{ fontSize: '2rem' }}>{a.emoji}</span>
                  <span style={{ fontSize: '0.8rem', marginTop: '0.3rem', fontWeight: 'bold' }}>{a.label}</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setIsAvatarModalOpen(false)}
              style={{ width: '100%', marginTop: '1rem', padding: '0.6rem', borderRadius: '20px', border: 'none', background: '#ECEFF1', color: '#546E7A', fontWeight: 'bold', cursor: 'pointer' }}
            >
              とじる
            </button>
          </div>
        </div>
      )}

      {/* 💌 フィードバックモーダル */}
      {isFeedbackOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000,
          padding: '1rem'
        }}>
          <div className="modal-responsive" style={{ background: 'white', borderRadius: '20px', padding: '1.25rem', width: '100%', maxWidth: '440px', maxHeight: '90dvh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 0.8rem 0', textAlign: 'center', color: '#3498DB' }}>
              💌 アプリのご意見・ご感想
            </h3>

            <div style={{ display: 'flex', background: '#F0F3F4', borderRadius: '20px', padding: '3px', marginBottom: '1rem' }}>
              <button
                type="button"
                onClick={() => setFeedbackRole('child')}
                style={{
                  flex: 1,
                  padding: '0.4rem',
                  borderRadius: '18px',
                  border: 'none',
                  background: feedbackRole === 'child' ? '#FF6B6B' : 'transparent',
                  color: feedbackRole === 'child' ? 'white' : '#555',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                👦 こども用
              </button>
              <button
                type="button"
                onClick={() => setFeedbackRole('parent')}
                style={{
                  flex: 1,
                  padding: '0.4rem',
                  borderRadius: '18px',
                  border: 'none',
                  background: feedbackRole === 'parent' ? '#3498DB' : 'transparent',
                  color: feedbackRole === 'parent' ? 'white' : '#555',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                👨‍👩‍👧 おとな・ほごしゃ用
              </button>
            </div>

            <form onSubmit={handleSubmitFeedback}>
              {feedbackRole === 'child' ? (
                <div>
                  <label style={{ display: 'block', fontWeight: 'bold', marginBottom: '0.4rem', color: '#2C3E50' }}>
                    このアプリは たのしい？
                  </label>
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', margin: '0.8rem 0', fontSize: '1.8rem' }}>
                    {[1, 2, 3, 4, 5].map(star => (
                      <span
                        key={star}
                        onClick={() => setFeedbackRating(star)}
                        style={{ cursor: 'pointer', filter: star <= feedbackRating ? 'none' : 'grayscale(100%) opacity(40%)' }}
                      >
                        ⭐
                      </span>
                    ))}
                  </div>
                  <textarea
                    rows={3}
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    placeholder="例: ピンが かわいくて たのしかった！"
                    style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #CCC', fontSize: '0.9rem', boxSizing: 'border-box' }}
                  />
                </div>
              ) : (
                <div>
                  <label style={{ display: 'block', fontWeight: 'bold', marginBottom: '0.4rem', color: '#2C3E50' }}>
                    全体の使いやすさ・満足度
                  </label>
                  <select
                    value={parentRating}
                    onChange={(e) => setParentRating(e.target.value)}
                    style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #CCC', marginBottom: '0.8rem' }}
                  >
                    <option value="とても満足">とても満足（子供だけでも直感的に使えた）</option>
                    <option value="満足">満足（デザインがわかりやすい）</option>
                    <option value="ふつう">ふつう</option>
                    <option value="改善が必要">改善が必要</option>
                  </select>
                  <textarea
                    rows={3}
                    value={parentComment}
                    onChange={(e) => setParentComment(e.target.value)}
                    placeholder="ご意見・改善要望・気づいた点をご自由にご記入ください"
                    style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #CCC', fontSize: '0.9rem', boxSizing: 'border-box' }}
                  />
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.8rem', marginTop: '1.2rem' }}>
                <button
                  type="button"
                  onClick={() => setIsFeedbackOpen(false)}
                  style={{ flex: 1, padding: '0.6rem', borderRadius: '20px', border: 'none', background: '#ECEFF1', color: '#546E7A', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  やめる
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingFeedback}
                  style={{ flex: 2, padding: '0.6rem', borderRadius: '20px', border: 'none', background: feedbackRole === 'child' ? '#FF6B6B' : '#3498DB', color: 'white', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  {isSubmittingFeedback ? '送信中...' : '💌 送信する！'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 🔔 トースト通知 */}
      {toastMessage && (
        <div className="app-toast">
          {toastMessage}
        </div>
      )}

    </div>
  );
}

export default App;
