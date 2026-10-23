// Web Audio API による効果音ユーティリティ
// 外部音声ファイルに依存せず、軽量かつ確実に子供が喜ぶ音を鳴らします

class SoundEffectsManager {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return null;
      if (!this.ctx) {
        this.ctx = new AudioContextClass();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  /**
   * 指定周波数と長さでビープ音を再生
   */
  public playBeep(freq = 600, duration = 0.1, type: OscillatorType = 'sine'): void {
    if (this.muted) return;
    try {
      const ctx = this.getContext();
      if (!ctx) return;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);

      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch {
      // ユーザー操作前ブロックなどの例外を安全に無視
    }
  }

  /**
   * チェックを入れたときの軽快な音 (高音 750Hz)
   */
  public playCheckOn(): void {
    this.playBeep(750, 0.09, 'sine');
  }

  /**
   * チェックを外したときの音 (低音 400Hz)
   */
  public playCheckOff(): void {
    this.playBeep(400, 0.09, 'sine');
  }

  /**
   * ルーレットシャッフル音
   */
  public playShuffle(): void {
    this.playBeep(880, 0.05, 'triangle');
  }

  /**
   * 成功・おみくじ結果・準備完了ファンファーレ (ド・ミ・ソ・高いド！)
   */
  public playFanfare(): void {
    if (this.muted) return;
    this.playBeep(523.25, 0.08); // C5 (ド)
    setTimeout(() => this.playBeep(659.25, 0.08), 90); // E5 (ミ)
    setTimeout(() => this.playBeep(783.99, 0.12), 180); // G5 (ソ)
    setTimeout(() => this.playBeep(1046.50, 0.28), 270); // C6 (高いド！)
  }
}

export const soundEffects = new SoundEffectsManager();
