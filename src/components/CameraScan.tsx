import { useEffect, useRef, useState } from 'react';
import { Camera, Flashlight, Plus } from 'lucide-react';
import { findByTag } from '../data/cart';
import { variantLabel } from '../data/lots';
import { useData } from '../data/store';
import { readPicture } from '../domain/code128';
import { parseTagCode } from '../domain/tagCode';
import { Button, Modal } from './ui';

/** What some browsers can do by themselves. Where it is missing, our own reader does it alone. */
interface Detector { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
declare const BarcodeDetector: (new (options: { formats: string[] }) => Detector) | undefined;

/** The same tag counts again only after it was out of sight this long, so a shaking hand never counts twice. */
const OUT_OF_SIGHT = 1500;

function why(e: unknown): string {
  const name = e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError') return 'The browser may not use the camera. Allow the camera for this page in the browser settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'This device has no camera.';
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it and try again.';
  return 'The camera did not start.';
}

let sound: AudioContext | null = null;
function beep(): void {
  navigator.vibrate?.(60);
  try {
    sound ??= new AudioContext();
    const tone = sound.createOscillator();
    const level = sound.createGain();
    level.gain.value = 0.08;
    tone.frequency.value = 1400;
    tone.connect(level).connect(sound.destination);
    tone.start();
    tone.stop(sound.currentTime + 0.09);
  } catch {
    // no sound on this device
  }
}

/** Reads tags with the camera until it is closed; once: only the first tag. */
export function CameraScan({ onCode, onClose, once = false }: { onCode: (code: string) => void; onClose: () => void; once?: boolean }) {
  const { designs, variants, batches } = useData();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [read, setRead] = useState<{ code: string; count: number } | null>(null);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [light, setLight] = useState(false);
  // The camera runs on while the screen behind it changes with every tag.
  const now = useRef({ onCode, onClose });
  now.current = { onCode, onClose };

  const take = (code: string) => {
    beep();
    setRead((r) => ({ code, count: (r?.count ?? 0) + 1 }));
    now.current.onCode(code);
    if (once) now.current.onClose();
  };

  useEffect(() => {
    let over = false;
    let timer = 0;
    let stream: MediaStream | null = null;
    let last = { code: '', seen: 0 };
    const canvas = document.createElement('canvas');
    const picture = canvas.getContext('2d', { willReadFrequently: true });
    let detector: Detector | null = null;
    try {
      detector = typeof BarcodeDetector === 'undefined' ? null : new BarcodeDetector({ formats: ['code_128'] });
    } catch {
      detector = null;
    }
    const look = async () => {
      const v = video.current;
      if (over || !v) return;
      if (v.videoWidth > 0 && picture) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        picture.drawImage(v, 0, 0);
        const found = [readPicture(picture.getImageData(0, 0, canvas.width, canvas.height)) ?? '', ...(detector ? (await detector.detect(v).catch(() => [])).map((x) => x.rawValue) : [])];
        const code = found.find((c) => parseTagCode(c));
        if (over) return;
        if (code) {
          const again = code !== last.code || Date.now() - last.seen > OUT_OF_SIGHT;
          last = { code, seen: Date.now() };
          if (again) take(code);
          if (once) return;
        }
      }
      timer = window.setTimeout(() => void look(), 90);
    };
    const start = async () => {
      if (!navigator.mediaDevices) return setError('The camera works only on a secure address (https) or on this computer itself.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (over) return stream.getTracks().forEach((t) => t.stop());
        setTrack(stream.getVideoTracks()[0] ?? null);
        video.current!.srcObject = stream;
        await video.current!.play();
        void look();
      } catch (e) {
        if (!over) setError(why(e));
      }
    };
    void start();
    return () => {
      over = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const tag = read ? findByTag(read.code, variants, batches) : null;
  const hasLight = Boolean((track?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch);
  return (
    <Modal
      title={once ? 'Scan a tag' : 'Scan tags with the camera'} onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="num text-sm font-semibold">{read ? `${read.count} scanned` : ''}</span>
          <span className="flex gap-2">
            {hasLight ? <Button aria-pressed={light} onClick={() => { void track?.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] }); setLight(!light); }}><Flashlight size={16} /> Light</Button> : null}
            <Button tone="primary" onClick={onClose}>Done</Button>
          </span>
        </div>
      }
    >
      {error ? <p role="alert" className="text-sm font-medium text-rose-700">{error}</p> : (
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-slate-900">
            <video ref={video} muted playsInline className="block aspect-video w-full object-cover" />
            <span className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 bg-rose-500" />
          </div>
          <p role="status" className="text-sm">{read ? <b>{tag ? variantLabel(tag.variant.id, designs, variants) : 'This tag is not in the list'}</b> : 'Hold the lines of the tag across the red line, about a hand away.'}</p>
          {read && tag && !once ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>The same tag again: take it away for 2 seconds, or press the button.</span>
              <Button onClick={() => take(read.code)}><Plus size={14} /> One more of this</Button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** Beside every box where a tag can be scanned. */
export function CameraButton({ onCode, once = false }: { onCode: (code: string) => void; once?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label="Scan with the camera" title="Scan with the camera" className="shrink-0 rounded-lg p-1.5 text-brand-700 hover:bg-brand-50" onClick={() => setOpen(true)}><Camera size={18} /></button>
      {open ? <CameraScan onCode={onCode} once={once} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
