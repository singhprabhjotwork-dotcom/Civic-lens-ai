import React, { useState } from "react";

interface ResilientImageProps {
  src: string;
  fallbackSrc?: string;
  alt: string;
  className?: string;
  fallbackIcon?: string;
  fallbackTitle?: string;
}

export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  fallbackSrc,
  alt,
  className = "w-full h-full object-cover",
  fallbackIcon = "photo_camera",
  fallbackTitle = "Visual Telemetry Frame",
}) => {
  const [stage, setStage] = useState<"primary" | "fallback" | "css">("primary");

  if (stage === "css") {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-highest text-on-surface-variant p-4 ${className}`}
        role="img"
        aria-label={alt}
      >
        <span className="material-symbols-outlined text-3xl text-primary mb-2">
          {fallbackIcon}
        </span>
        <span className="text-xs font-medium text-center text-on-surface-variant">
          {fallbackTitle}
        </span>
      </div>
    );
  }

  const activeSrc = stage === "primary" ? src : fallbackSrc || src;

  return (
    <img
      src={activeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => {
        if (stage === "primary" && fallbackSrc && fallbackSrc !== src) {
          setStage("fallback");
        } else {
          setStage("css");
        }
      }}
    />
  );
};
