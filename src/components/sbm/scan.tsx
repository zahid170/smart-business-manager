import { useEffect, useRef, useState } from "react";
import { Button } from "./kit";

type Detector = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
};

type DetectorCtor = new (options?: { formats?: string[] }) => Detector;

export function BarcodeScanButton({
  onCode,
  label,
  unsupported,
  cancel,
}: {
  onCode: (code: string) => void;
  label: string;
  unsupported: string;
  cancel: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let stop = false;
    let timer = 0;
    let stream: MediaStream | null = null;
    const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
      setNote(unsupported);
      return;
    }
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stop) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        const detector = new Ctor({ formats: ["ean_13", "ean_8", "code_128", "code_39", "upc_a", "upc_e", "qr_code"] });
        const tick = async () => {
          if (stop || !videoRef.current) return;
          try {
            const found = await detector.detect(videoRef.current);
            const value = found.find((row) => row.rawValue)?.rawValue;
            if (value) {
              onCode(value);
              setOpen(false);
              return;
            }
          } catch {
            /* the next frame may be readable */
          }
          timer = window.setTimeout(() => void tick(), 280);
        };
        timer = window.setTimeout(() => void tick(), 400);
      } catch {
        setNote(unsupported);
      }
    })();
    return () => {
      stop = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [open, onCode, unsupported]);

  return (
    <div className="space-y-2">
      <Button type="button" tone="quiet" onClick={() => { setNote(null); setOpen((value) => !value); }}>
        {open ? cancel : label}
      </Button>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      {open ? <video ref={videoRef} className="max-h-56 w-full rounded-lg bg-ink" muted playsInline /> : null}
    </div>
  );
}
