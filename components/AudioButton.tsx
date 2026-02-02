import React, { useState, useRef, useEffect } from 'react';
import { fetchGeminiAudioData } from '../services/ttsService';

interface AudioButtonProps {
  text: string;
  autoPlay?: boolean;
}

type AudioState = 'idle' | 'loading' | 'playing' | 'ready';

// Short silent WAV to unlock iOS/WebView audio contexts
const SILENT_AUDIO = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

const AudioButton: React.FC<AudioButtonProps> = ({ text, autoPlay = false }) => {
  const [status, setStatus] = useState<AudioState>('idle');
  const audioDataRef = useRef<string | null>(null);
  const audioObjRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioObjRef.current) {
        audioObjRef.current.pause();
        audioObjRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    if (autoPlay && status === 'idle') {
      const runAutoPlay = async () => {
        if (mounted) await handlePlayClick(false);
      };
      runAutoPlay();
    }
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // 1. Play using HTML5 Audio Element
  const playAudioElement = async (src: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      if (!audioObjRef.current) {
        audioObjRef.current = new Audio();
      }
      
      const audio = audioObjRef.current;
      
      // Interrupt current playback if any
      audio.pause();
      audio.currentTime = 0;
      
      audio.src = src;
      
      const onEnded = () => {
        setStatus('idle');
        resolve();
      };
      const onError = (e: Event | string) => {
        setStatus('idle');
        console.warn("Audio element error:", e);
        reject(new Error("Audio playback failed"));
      };

      audio.onended = onEnded;
      audio.onerror = onError;

      // Promise based play
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            setStatus('playing');
          })
          .catch((e) => {
            console.warn("Play blocked/failed:", e);
            setStatus('idle');
            reject(e);
          });
      } else {
        // Older browsers
        setStatus('playing');
      }
    });
  };

  // 2. Fallback: Google Translate TTS
  const playGoogleFallback = async () => {
    try {
        console.log("Attempting Google Translate TTS Fallback...");
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=th&client=tw-ob`;
        await playAudioElement(url);
    } catch (e) {
        throw new Error("Google TTS failed");
    }
  };

  // 3. Last Resort: Native Browser SpeechSynthesis
  const playNativeFallback = () => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
        console.warn("No native speech synthesis available.");
        setStatus('idle');
        return;
    }
    
    console.log("Attempting Native SpeechSynthesis Fallback...");
    
    try {
        window.speechSynthesis.cancel();
        
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'th-TH'; 
        utterance.rate = 0.9;
        
        utterance.onstart = () => setStatus('playing');
        utterance.onend = () => setStatus('idle');
        utterance.onerror = (e) => {
            console.warn("Native speech error", e);
            setStatus('idle');
        };

        window.speechSynthesis.speak(utterance);
        
        // Safety: If it doesn't start in 500ms, assume it failed silently (common in WebViews) and reset UI
        // But we don't alert the user, we just let it be.
        setTimeout(() => {
            setStatus(prev => prev === 'playing' ? prev : 'idle'); 
        }, 500);

        // Watchdog: Force idle after 4 seconds
        setTimeout(() => {
            setStatus(prev => prev === 'playing' ? 'idle' : prev);
        }, 4000);
    } catch (e) {
        console.error("Native TTS crashed:", e);
        setStatus('idle');
    }
  };

  const handlePlayClick = async (isUserInteraction: boolean) => {
    if (status === 'playing' || status === 'loading') return;

    // === CRITICAL FIX FOR KAKAOTALK / IOS ===
    // We must "bless" the audio element immediately inside the click handler.
    // Playing a silent sound synchronously unlocks the audio context for async calls later.
    if (isUserInteraction) {
        if (!audioObjRef.current) audioObjRef.current = new Audio();
        const audio = audioObjRef.current;
        // Playing silent audio to capture the user gesture token
        audio.src = SILENT_AUDIO;
        audio.play().catch(() => {}); // It's okay if this fails, we just try our best
    }
    // =========================================

    // A. Cached Gemini Audio
    if (audioDataRef.current) {
      try {
        await playAudioElement(audioDataRef.current);
      } catch (e) {
        // Fallback chain
        try { await playGoogleFallback(); } 
        catch (err) { playNativeFallback(); }
      }
      return;
    }

    // B. Fetch New Audio
    try {
      setStatus('loading');
      
      const dataUri = await fetchGeminiAudioData(text);
      audioDataRef.current = dataUri;

      await playAudioElement(dataUri);

    } catch (error: any) {
      // 1. Log (silent fallback)
      console.warn("Gemini TTS failed, switching to fallback:", error.message);
      
      // 2. Try Google Translate Fallback
      try {
        await playGoogleFallback();
      } catch (googleError) {
        console.warn("Google TTS failed, switching to native:", googleError);
        
        // 3. Try Native Fallback
        // Do NOT alert even if this fails. Just fail gracefully.
        playNativeFallback();
      }
    }
  };

  return (
    <button
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation(); 
        handlePlayClick(true);
      }}
      disabled={status === 'loading' || status === 'playing'}
      type="button" 
      className={`
        flex items-center justify-center gap-2 px-6 py-4 rounded-full text-white font-medium shadow-lg transition-all transform active:scale-95
        ${status === 'loading' ? 'bg-indigo-400 cursor-wait' : 
          status === 'playing' ? 'bg-green-500 cursor-default' :
          status === 'ready' ? 'bg-amber-500 hover:bg-amber-600 animate-pulse' : 
          'bg-indigo-600 hover:bg-indigo-700 hover:shadow-xl'}
      `}
    >
      {status === 'loading' ? (
        <span className="flex space-x-1">
          <span className="w-1 h-4 bg-white animate-[bounce_1s_infinite_0ms]"></span>
          <span className="w-1 h-4 bg-white animate-[bounce_1s_infinite_200ms]"></span>
          <span className="w-1 h-4 bg-white animate-[bounce_1s_infinite_400ms]"></span>
        </span>
      ) : status === 'playing' ? (
        <>
           <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6 animate-pulse">
            <path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 001.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06zM18.584 5.106a.75.75 0 011.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 11-1.06-1.06 2.75 2.75 0 000-3.892.75.75 0 011.06-1.06 4.25 4.25 0 010 6.014.75.75 0 01-1.06-1.06 2.75 2.75 0 000-3.892.75.75 0 010-1.06z" />
          </svg>
          <span>재생 중...</span>
        </>
      ) : status === 'ready' ? (
        <>
           <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
            <path fillRule="evenodd" d="M4.5 5.653c0-1.426 1.529-2.33 2.779-1.643l11.54 6.348c1.295.712 1.295 2.573 0 3.285L7.28 19.991c-1.25.687-2.779-.217-2.779-1.643V5.653z" clipRule="evenodd" />
          </svg>
           <span>재생 (준비됨)</span>
        </>
      ) : (
        <>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
            <path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 001.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06zM18.584 5.106a.75.75 0 011.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 11-1.06-1.06 2.75 2.75 0 000-3.892.75.75 0 011.06-1.06 4.25 4.25 0 010 6.014.75.75 0 01-1.06-1.06 2.75 2.75 0 000-3.892.75.75 0 010-1.06z" />
            <path d="M16.463 8.288a.75.75 0 011.06 0 2.75 2.75 0 010 3.892.75.75 0 01-1.06-1.06 1.25 1.25 0 000-1.772.75.75 0 010-1.06z" />
          </svg>
          <span>듣기</span>
        </>
      )}
    </button>
  );
};

export default AudioButton;