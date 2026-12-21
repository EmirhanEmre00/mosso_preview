'use client';

import { memo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, Heart } from 'lucide-react';
import { colorPhoto } from '@/lib/photos.mjs';
import { money, type Product } from '@/lib/products';
import { sitePath } from '@/lib/site-path';
import { useCalmTransition } from '@/lib/use-calm-transition';

/* Animating the whole transform string lets the browser run the entrance on the compositor.
   Separate x/y values are written from JavaScript on every frame and stutter while scrolling. */
const hidden = { opacity: 0, transform: 'translateY(14px)' };
const shown = { opacity: 1, transform: 'translateY(0px)' };
const viewport = { once: true };

type Props = {
  product: Product;
  index: number;
  favorite: boolean;
  /* The color to start with, for example the filtered or the favorite one. */
  color?: string;
  onOpen: (product: Product, color?: string) => void;
  onToggleFavorite: (id: string, color?: string) => void;
};

function ProductCard({ product, index, favorite, color, onOpen, onToggleFavorite }: Props) {
  const calm = useCalmTransition();
  const [picked, setPicked] = useState({ from: color, name: color });
  const wanted = picked.from === color ? picked.name : color;
  const shade = product.colors.some((c) => c.name === wanted) ? wanted : undefined;
  const photo = colorPhoto(product, shade);
  const current = shade || product.colors.find((c) => c.gallery?.[0] === photo)?.name;
  return (
    <motion.article
      className="product-card"
      initial={hidden}
      whileInView={shown}
      viewport={viewport}
      transition={calm({ delay: (index % 4) * 0.09, duration: 0.6 })}
    >
      <div className="product-photo">
        <button
          className="photo-link"
          onClick={() => onOpen(product, current)}
          aria-label={`${product.name} ürününü incele`}
        >
          <img
            key={photo}
            src={sitePath(photo)}
            alt={product.name}
            loading="lazy"
            decoding="async"
          />
        </button>
        {product.tag && (
          <span className={`tag ${product.oldPrice ? 'sale' : ''}`}>{product.tag}</span>
        )}
        <button
          className={`favorite ${favorite ? 'selected' : ''}`}
          aria-label={`${product.name} ${favorite ? 'favorilerden çıkar' : 'favorilere ekle'}`}
          aria-pressed={favorite}
          onClick={() => onToggleFavorite(product.id, current)}
        >
          <Heart size={19} fill={favorite ? 'currentColor' : 'none'} />
        </button>
        <button className="quick-view" onClick={() => onOpen(product, current)}>
          Ürünü incele <ArrowUpRight size={17} />
        </button>
      </div>
      <div className="product-meta">
        <span>{product.category}</span>
        <div className="swatches">
          {product.colors.map((c) => (
            <button
              type="button"
              key={c.name}
              title={c.name}
              aria-label={`${product.name} ${c.name} rengini göster`}
              aria-pressed={c.name === current}
              onClick={() => setPicked({ from: color, name: c.name })}
            >
              <i style={{ backgroundColor: c.hex }} />
            </button>
          ))}
        </div>
      </div>
      <button className="product-name" onClick={() => onOpen(product, current)}>
        {product.name}
      </button>
      <div className="price">
        {money(product.price)} {product.oldPrice && <del>{money(product.oldPrice)}</del>}
      </div>
    </motion.article>
  );
}

export default memo(ProductCard);
