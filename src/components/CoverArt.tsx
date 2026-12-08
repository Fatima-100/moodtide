import React, { useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';

interface CoverArtProps {
  src?: string | null;
  alt?: string;
  className?: string;
  iconClassName?: string;
  loading?: 'lazy' | 'eager';
}

export const CoverArt: React.FC<CoverArtProps> = ({
  src,
  alt = '',
  className = 'w-full h-full object-cover',
  iconClassName = 'w-5 h-5 text-zinc-500',
  loading,
}) => {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src || broken) {
    return <Music2 className={iconClassName} aria-hidden="true" />;
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      onError={() => setBroken(true)}
      className={className}
    />
  );
};
