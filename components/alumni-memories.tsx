"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { X, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { MEMORIES, type Memory } from "@/data/alumni";
import { AlumniFrame } from "@/components/alumni-frame";
import { AlumniBrand } from "@/components/alumni-brand";

/**
 * „Trenuci koji ostaju” — galerija uspomena kao let kroz oblak fotografija
 * (po uzoru na fundraising.web3privacy.info).
 *
 * Sekcija se zalepi za ekran, a fotografije stoje u 3D prostoru, jedna iza
 * druge, raspoređene u spiralu oko naslova. Skrol nadole vozi „kameru”
 * napred: daleke slike su sitne i sive, a dok prilaze rastu, dobijaju boju i
 * na kraju proleću pored gledaoca.
 *
 * Uz „smanjeno kretanje” (ili bez JavaScripta) ostaje obična mreža slika.
 * Klik otvara uvećan prikaz: strelice levo/desno, `Escape` zatvara, fokus
 * ostaje zarobljen unutar prikaza i vraća se na fotografiju sa koje se pošlo.
 *
 * Prethodna verzija (traka koja klizi ulevo) je sačuvana u
 * `components/alumni-memories-lanac.tsx`.
 *
 * Fotografije se dodaju u `data/alumni.ts` (niz `MEMORIES`).
 */

const FLY_QUERY = "(prefers-reduced-motion: no-preference)";
// rastojanje kamere od ekrana je `perspective: 1000px` u CSS-u (.al-tunel__space);
// NEAR mora ostati manji od toga, inače slika prođe „iza” kamere
/** razmak između dve fotografije po dubini, u px */
const GAP = 250;
/** koliko je prva fotografija udaljena na početku */
const START = 260;
/** najdalja dubina na kojoj se fotografija još vidi */
const FAR = 2700;
/** dubina na kojoj fotografija nestaje pored gledaoca */
const NEAR = 820;
/** koliko px skrola nadole po px puta kamere (veće = sporije) */
const PACE = 0.6;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (e0: number, e1: number, v: number) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** mesto svake fotografije u ravni: spirala oko sredine, uvek isto */
const SPOTS = MEMORIES.map((_, i) => {
  const angle = i * 2.39996 + 0.6; // zlatni ugao, da se ne poklapaju
  const r = 0.5 + 0.42 * ((i * 0.6180339) % 1);
  return {
    x: Math.cos(angle) * r,
    y: Math.sin(angle) * r,
    tilt: (((i * 7 + 3) % 9) - 4) * 0.9,
  };
});

/** ukupan put kamere od prve do poslednje fotografije */
const TRAVEL = START + (MEMORIES.length - 1) * GAP + NEAR + 40;

/**
 * Medij na kartici: fotografija, ili snimak (bez zvuka, u petlji) koji pušta
 * i zaustavlja petlja leta, kad je kartica blizu.
 */
function CardMedia({ memory }: { memory: Memory }) {
  if (!memory.video) {
    return (
      <AlumniFrame
        src={memory.src}
        alt={memory.alt}
        sizes="(min-width: 1024px) 30vw, 70vw"
      />
    );
  }

  return (
    <div className="al-frame">
      <video
        className="al-frame__video"
        src={memory.video}
        poster={memory.src ?? undefined}
        muted
        loop
        playsInline
        preload="none"
        aria-label={memory.alt}
      />
      <span className="al-frame__play" aria-hidden="true">
        <Play className="size-3.5" fill="currentColor" />
      </span>
    </div>
  );
}

export function AlumniMemories() {
  const tunnelRef = useRef<HTMLDivElement>(null);
  const cloudRef = useRef<HTMLUListElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  /** skok skrola do kartice koja dobije fokus tastaturom (postavlja efekat) */
  const focusJumpRef = useRef<(i: number) => void>(() => {});

  const [open, setOpen] = useState<number | null>(null);

  const photos = MEMORIES.filter((m) => !m.video).length;
  const videos = MEMORIES.length - photos;

  /* ---------- let kroz oblak fotografija ---------- */
  useEffect(() => {
    const tunnel = tunnelRef.current;
    const cloud = cloudRef.current;
    const center = centerRef.current;
    if (!tunnel || !cloud || !center) return;

    const mq = window.matchMedia(FLY_QUERY);
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const cards = Array.from(cloud.querySelectorAll<HTMLElement>(".al-tunel__card"));
    const vids = cards.map((c) => c.querySelector("video"));
    vids.forEach((v) => v && (v.muted = true));

    let on = false;
    let target = 0;
    let shown = 0;
    // blago naginjanje celog oblaka za mišem
    let aimX = 0;
    let aimY = 0;
    let tiltX = 0;
    let tiltY = 0;
    let raf = 0;
    let last = 0;
    let lastWidth = 0;
    let halfW = 0;
    let halfH = 0;

    const measure = () => {
      lastWidth = window.innerWidth;
      halfW = window.innerWidth / 2;
      halfH = window.innerHeight / 2;
      tunnel.style.height = `${Math.round(TRAVEL * PACE + window.innerHeight)}px`;
    };

    const progress = () => {
      const r = tunnel.getBoundingClientRect();
      return clamp01(-r.top / Math.max(1, r.height - window.innerHeight));
    };

    const paint = (p: number) => {
      const cam = p * TRAVEL;
      // na uskom ekranu slike idu šire od sredine, da ne prekriju naslov
      const spreadX = halfW * (halfW < 520 ? 1.05 : 0.92);
      // uspravan ekran (telefon): više prostora gore i dole nego sa strane
      const spreadY = halfH * (halfH > halfW * 1.3 ? 1.02 : 0.86);

      cards.forEach((card, i) => {
        const z = cam - START - i * GAP;
        const video = vids[i];
        if (z < -FAR || z > NEAR) {
          if (card.dataset.out === undefined) {
            card.dataset.out = "";
            card.style.opacity = "0";
            video?.pause();
          }
          return;
        }
        delete card.dataset.out;
        const s = SPOTS[i];
        // pojavljuje se iz daljine, nestaje kad proleti pored gledaoca
        const a = smoothstep(-FAR, -FAR + 900, z) * (1 - smoothstep(NEAR - 460, NEAR, z));
        card.style.opacity = a.toFixed(3);
        card.style.transform = `translate3d(${(s.x * spreadX).toFixed(1)}px, ${(s.y * spreadY).toFixed(1)}px, ${z.toFixed(1)}px) rotate(${s.tilt}deg)`;
        const near = z > -1100;
        if (near !== (card.dataset.near !== undefined)) {
          if (near) card.dataset.near = "";
          else delete card.dataset.near;
        }
        if (video) {
          if (z > -1400 && a > 0.2) {
            if (video.paused) video.play().catch(() => {});
          } else if (!video.paused) video.pause();
        }
      });

      // naslov se malo povuče kad let krene, ali ostaje čitljiv
      center.style.opacity = (1 - 0.35 * smoothstep(0.02, 0.18, p)).toFixed(3);
      cloud.style.transform = `rotateX(${tiltY.toFixed(2)}deg) rotateY(${tiltX.toFixed(2)}deg)`;
    };

    // glatko praćenje skrola i miša; petlja se odmara kad sve stigne
    const tick = (now: number) => {
      const dt = Math.min(100, now - (last || now));
      last = now;
      const k = 1 - Math.pow(1 - 0.12, dt / 16.667);
      shown += (target - shown) * k;
      tiltX += (aimX - tiltX) * k * 0.6;
      tiltY += (aimY - tiltY) * k * 0.6;
      const settled =
        Math.abs(target - shown) < 0.00005 &&
        Math.abs(aimX - tiltX) < 0.01 &&
        Math.abs(aimY - tiltY) < 0.01;
      if (settled) {
        shown = target;
        tiltX = aimX;
        tiltY = aimY;
      }
      paint(shown);
      if (settled) {
        raf = 0;
        last = 0;
      } else {
        raf = requestAnimationFrame(tick);
      }
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onScroll = () => {
      target = progress();
      wake();
    };
    const onResize = () => {
      // na telefonu traka adrese menja samo visinu dok se skroluje: tada se
      // visina sekcije ne meri ponovo, da ne skoči
      if (window.innerWidth !== lastWidth) measure();
      else {
        halfH = window.innerHeight / 2;
      }
      target = shown = progress();
      paint(shown);
    };
    const onPointer = (e: PointerEvent) => {
      if (!fine.matches) return;
      aimX = ((e.clientX - halfW) / halfW) * 3;
      aimY = -((e.clientY - halfH) / halfH) * 2.2;
      wake();
    };

    focusJumpRef.current = (i: number) => {
      if (!on) return;
      // kartica staje malo ispred ravni ekrana, krupna i cela vidljiva
      const p = clamp01((START + i * GAP - 120) / TRAVEL);
      const top = tunnel.getBoundingClientRect().top + window.scrollY;
      const span = tunnel.offsetHeight - window.innerHeight;
      window.scrollTo({ top: top + p * span, behavior: "instant" });
      target = shown = p;
      paint(shown);
    };

    const enable = () => {
      if (on) return;
      on = true;
      tunnel.dataset.mode = "fly";
      measure();
      target = shown = progress();
      paint(shown);
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onResize);
      window.addEventListener("pointermove", onPointer, { passive: true });
    };
    const disable = () => {
      if (!on) return;
      on = false;
      tunnel.dataset.mode = "static";
      tunnel.style.height = "";
      cloud.style.transform = "";
      center.style.opacity = "";
      cards.forEach((c) => {
        c.style.transform = "";
        c.style.opacity = "";
        delete c.dataset.near;
        delete c.dataset.out;
      });
      vids.forEach((v) => v?.pause());
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const apply = () => (mq.matches ? enable() : disable());
    mq.addEventListener("change", apply);
    apply();

    return () => {
      mq.removeEventListener("change", apply);
      disable();
      focusJumpRef.current = () => {};
    };
  }, []);

  /* ---------- uvećan prikaz ---------- */
  const close = useCallback(() => {
    setOpen(null);
    openerRef.current?.focus({ preventScroll: true });
    openerRef.current = null;
  }, []);

  const step = useCallback((delta: number) => {
    setOpen((prev) =>
      prev === null ? prev : (prev + delta + MEMORIES.length) % MEMORIES.length
    );
  }, []);

  useEffect(() => {
    if (open === null) return;

    closeRef.current?.focus();

    // stranica ispod ne sme da se skroluje dok je prikaz otvoren
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
        return;
      }
      if (e.key !== "Tab") return;

      // fokus kruži samo unutar prikaza
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button");
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, close, step]);

  const current = open === null ? null : MEMORIES[open];

  return (
    <section className="al-memories al-memories--tunel" aria-labelledby="uspomene-naslov">
      <div ref={tunnelRef} className="al-tunel" data-mode="fly">
        <div className="al-tunel__stage">
          <div ref={centerRef} className="al-tunel__center">
            <h2 id="uspomene-naslov" className="al-memories__title">
              Trenuci koji ostaju
            </h2>
            <p className="al-memories__lead">
              <AlumniBrand>
                Projekti, putovanja, timovi i prijateljstva koja su obeležila
                godine provedene u SEFA-i.
              </AlumniBrand>
            </p>
            <p className="al-tunel__count" aria-hidden="true">
              <span>{photos} fotografija</span>
              {videos > 0 && <span>{videos} snimaka</span>}
            </p>
            <p className="al-tunel__hint" aria-hidden="true">
              Skroluj i uđi među uspomene
            </p>
          </div>

          {/* prostor sa perspektivom je svoj sloj, da naslov uvek ostane iznad */}
          <div className="al-tunel__space">
          <ul ref={cloudRef} className="al-tunel__cloud" aria-label="Fotografije i snimci">
            {MEMORIES.map((memory, i) => (
              <li
                key={`${memory.title}-${i}`}
                className="al-tunel__card"
                data-shape={memory.shape}
              >
                <button
                  type="button"
                  className="al-tunel__shot"
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) focusJumpRef.current(i);
                  }}
                  onClick={(e) => {
                    openerRef.current = e.currentTarget;
                    setOpen(i);
                  }}
                  aria-label={`${memory.video ? "Pusti" : "Uvećaj"}: ${memory.alt}`}
                >
                  <CardMedia memory={memory} />
                </button>
              </li>
            ))}
          </ul>
          </div>
        </div>
      </div>

      {current && (
        <div
          className="al-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`${current.title}${current.year ? `, ${current.year}` : ""}`}
          ref={dialogRef}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <button
            ref={closeRef}
            type="button"
            className="al-lightbox__close"
            onClick={close}
            aria-label="Zatvori"
          >
            <X className="size-5" />
          </button>

          <button
            type="button"
            className="al-lightbox__nav al-lightbox__nav--prev"
            onClick={() => step(-1)}
            aria-label="Prethodna uspomena"
          >
            <ChevronLeft className="size-6" />
          </button>

          <figure className="al-lightbox__figure">
            <div className="al-lightbox__frame" data-shape={current.shape}>
              {current.video ? (
                <video
                  key={current.video}
                  className="al-lightbox__video"
                  src={current.video}
                  poster={current.src ?? undefined}
                  controls
                  autoPlay
                  loop
                  playsInline
                  aria-label={current.alt}
                />
              ) : current.src ? (
                <Image
                  src={current.src}
                  alt={current.alt}
                  fill
                  sizes="90vw"
                  className="al-lightbox__img"
                />
              ) : (
                <span className="al-frame__empty" aria-hidden="true">
                  <span className="al-frame__corner" />
                  <span className="al-frame__corner" />
                  <span className="al-frame__corner" />
                  <span className="al-frame__corner" />
                </span>
              )}
            </div>
            <figcaption className="al-lightbox__caption">
              {current.year && (
                <span className="al-lightbox__caption-year">{current.year}</span>
              )}
              {current.description && (
                <span className="al-lightbox__caption-desc">{current.description}</span>
              )}
            </figcaption>
          </figure>

          <button
            type="button"
            className="al-lightbox__nav al-lightbox__nav--next"
            onClick={() => step(1)}
            aria-label="Sledeća uspomena"
          >
            <ChevronRight className="size-6" />
          </button>
        </div>
      )}
    </section>
  );
}
