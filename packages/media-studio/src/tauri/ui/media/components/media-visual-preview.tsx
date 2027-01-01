import { CircleX, Music2, Sparkles } from "lucide-react";
import { mediaAssetLabel } from "../../../../core/media/asset-label.js";
import { useEffect, useState, type JSX } from "react";
import {
  isMediaAssetKnownTransparent,
  resolveMediaAssetVideoLoopMode,
} from "../../../../core/media/video-quality.js";
import type {
  MediaAssetRecord,
  MediaGenerationAssetMetadata,
} from "../../../../core/media/contracts.js";
import { cn } from "../../lib/utils";
import { readMediaAssetReferencePreview } from "../media-runtime";

interface MediaAssetPreviewProps {
  asset: MediaAssetRecord;
  className?: string;
  controls?: boolean;
  fit?: "cover" | "contain";
  maxEdge?: number;
}

export const MediaAssetPreview = ({
  asset,
  className,
  controls = false,
  fit = "cover",
  maxEdge = 768,
}: MediaAssetPreviewProps): JSX.Element => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewElement, setPreviewElement] = useState<HTMLElement | null>(
    null,
  );
  const [visible, setVisible] = useState(false);
  const [decoded, setDecoded] = useState(false);

  useEffect(() => {
    if (!previewElement || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(previewElement);
    return () => observer.disconnect();
  }, [previewElement, visible]);

  useEffect(() => {
    if (!visible || (asset.kind === "audio" && !controls)) return;
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    setDecoded(false);
    void readMediaAssetReferencePreview(
      asset.id,
      maxEdge,
      asset.kind === "video" || asset.kind === "audio"
        ? asset.mimeType
        : "image/webp",
    )
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.id, asset.kind, asset.mimeType, controls, maxEdge, visible]);

  if (asset.kind === "audio" && !controls)
    return (
      <div
        ref={setPreviewElement}
        role="img"
        aria-label={mediaAssetLabel(asset)}
        className={cn(
          "flex items-center justify-center bg-slate-900 text-slate-400",
          className,
        )}
      >
        <Music2 className="h-10 w-10" />
      </div>
    );

  const audioSize = asset.kind === "audio" && "h-[54px] w-full";
  if (failed) {
    return (
      <div
        ref={setPreviewElement}
        role="img"
        aria-label="Preview unavailable"
        className={cn(
          "flex items-center justify-center bg-rose-950/35 text-rose-300",
          audioSize,
          className,
        )}
      >
        <CircleX className="h-8 w-8" />
      </div>
    );
  }

  if (!url) {
    return (
      <div
        ref={setPreviewElement}
        className={cn("animate-pulse bg-slate-900", audioSize, className)}
      />
    );
  }

  const objectFit = fit === "contain" ? "object-contain" : "object-cover";
  if (asset.kind === "audio")
    return (
      <audio
        ref={setPreviewElement}
        src={url}
        controls
        preload="metadata"
        aria-label={mediaAssetLabel(asset)}
        onError={() => setFailed(true)}
        className={cn(audioSize, className)}
      />
    );
  const loopMode = resolveMediaAssetVideoLoopMode(asset);
  const transparencyStyle = isMediaAssetKnownTransparent(asset)
    ? {
        backgroundColor: "#cbd5e1",
        backgroundImage:
          "conic-gradient(#94a3b8 25%, transparent 0 50%, #94a3b8 0 75%, transparent 0)",
        backgroundSize: "16px 16px",
      }
    : undefined;
  return asset.kind === "video" ? (
    <video
      ref={setPreviewElement}
      src={url}
      controls={controls}
      muted={!controls}
      loop={
        loopMode === "seamless" ||
        loopMode === "ping-pong" ||
        loopMode === "crossfade"
      }
      playsInline
      preload="metadata"
      aria-label={mediaAssetLabel(asset)}
      style={transparencyStyle}
      onLoadedData={() => setDecoded(true)}
      onError={() => setFailed(true)}
      className={cn(
        objectFit,
        !decoded && "animate-pulse bg-slate-900",
        className,
      )}
    />
  ) : (
    <img
      ref={setPreviewElement}
      src={url}
      alt={mediaAssetLabel(asset)}
      style={transparencyStyle}
      onError={() => setFailed(true)}
      className={cn(objectFit, className)}
    />
  );
};

interface MediaResourcePreviewProps {
  resourceId: string;
  metadata: Readonly<Record<string, MediaGenerationAssetMetadata>>;
  assets: readonly MediaAssetRecord[];
  className?: string;
}

export const MediaResourcePreview = ({
  resourceId,
  metadata,
  assets,
  className,
}: MediaResourcePreviewProps): JSX.Element => {
  const details = metadata[resourceId];
  const localSample = assets.find((asset) =>
    details?.sampleAssetIds.includes(asset.id),
  );

  if (localSample) {
    return <MediaAssetPreview asset={localSample} className={className} />;
  }

  const remoteSample = details?.sampleImages[0]?.url;
  if (remoteSample) {
    return (
      <img
        src={remoteSample}
        alt=""
        referrerPolicy="no-referrer"
        className={cn("bg-slate-900 object-cover", className)}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-slate-600",
        className,
      )}
    >
      <Sparkles className="h-9 w-9" />
    </div>
  );
};
