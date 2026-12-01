/* eslint-disable react-hooks/set-state-in-effect */
"use client";

import Image from "next/image";
import { UserRound } from "lucide-react";
import { AvatarProps } from "@/src/types";
import { useEffect, useState } from "react";
import { getAvatarInitial } from "@/src/utils/avatar";

export default function Avatar({
  name,
  src,
  size,
  className = "",
  fallback,
}: AvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageSrc = src?.trim() || null;
  const initial = getAvatarInitial(name);

  useEffect(() => {
    setImageFailed(false);
  }, [imageSrc]);

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-chart-4/10 ${className}`}
      style={{ width: size, height: size }}
      aria-label={name || "User"}
    >
      {imageSrc && !imageFailed ? (
        <Image
          src={imageSrc}
          alt={name || "User"}
          width={size}
          height={size}
          sizes={`${size}px`}
          className="h-full w-full rounded-full object-cover"
          unoptimized
          onError={() => setImageFailed(true)}
        />
      ) : fallback ? (
        fallback
      ) : initial ? (
        <span className="select-none font-semibold text-chart-4">
          {initial}
        </span>
      ) : (
        <UserRound
          size={Math.round(size * 0.55)}
          className="text-chart-4"
          aria-hidden="true"
        />
      )}
    </div>
  );
}
