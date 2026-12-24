(function (window, document) {
  'use strict';

  const prefersReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isFinePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine)').matches;

  function init() {
    const M = window.Motion;
    const animate = M && typeof M.animate === 'function' ? M.animate : null;
    const inView = M && typeof M.inView === 'function' ? M.inView : null;
    const stagger = M && typeof M.stagger === 'function' ? M.stagger : null;
    const spring = M && typeof M.spring === 'function' ? M.spring : null;

    window.FiFlowMotion = {
      available: Boolean(animate),
      reducedMotion: prefersReduced
    };

    if (prefersReduced) {
      return;
    }

    // 1. Staggered reveal on hero actions & executive summary strip
    const heroItems = document.querySelectorAll('[data-motion-hero]');
    if (heroItems.length > 0 && animate) {
      try {
        animate(
          heroItems,
          { opacity: [0.85, 1], transform: ['translateY(10px)', 'translateY(0px)'] },
          {
            delay: stagger ? stagger(0.07) : 0,
            duration: 0.45,
            easing: [0.16, 1, 0.3, 1]
          }
        );
      } catch (_) {}
    }

    // 2. Scroll-triggered stagger on pricing cards, comparison rows, Indique & Ganhe cards
    document.querySelectorAll('[data-motion-stagger]').forEach((container) => {
      const children = container.querySelectorAll(':scope > *');
      if (!children.length) return;
      if (inView && animate) {
        try {
          inView(
            container,
            () => {
              animate(
                children,
                { opacity: [0.75, 1], transform: ['translateY(14px)', 'translateY(0px)'] },
                {
                  delay: stagger ? stagger(0.06) : 0,
                  duration: 0.45,
                  easing: [0.16, 1, 0.3, 1]
                }
              );
            },
            { amount: 0.15 }
          );
        } catch (_) {}
      }
    });

    // 3. Tactile spring feedback on interactive buttons/tabs
    if (animate) {
      document.querySelectorAll('[data-motion-tap], [data-choose-plan], [data-checkout-method], [data-screen-tab]').forEach((el) => {
        if (el.__ffTapBound) return;
        el.__ffTapBound = true;
        el.addEventListener('pointerdown', () => {
          try {
            animate(el, { scale: 0.98 }, { duration: 0.12 });
          } catch (_) {}
        });
        const reset = () => {
          try {
            animate(
              el,
              { scale: 1 },
              spring ? { type: spring, stiffness: 380, damping: 24 } : { duration: 0.2 }
            );
          } catch (_) {}
        };
        el.addEventListener('pointerup', reset);
        el.addEventListener('pointercancel', reset);
        el.addEventListener('pointerleave', reset);
      });
    }

    // 4. Desktop magnetic micro-physics on primary CTAs (transform-only, max +/-4px)
    if (isFinePointer && animate) {
      document.querySelectorAll('[data-magnetic]').forEach((el) => {
        if (el.__ffMagBound) return;
        el.__ffMagBound = true;
        el.addEventListener('pointermove', (e) => {
          const rect = el.getBoundingClientRect();
          const dx = Math.max(-4, Math.min(4, ((e.clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2)) * 4));
          const dy = Math.max(-4, Math.min(4, ((e.clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2)) * 4));
          try {
            animate(el, { x: dx, y: dy }, { duration: 0.15 });
          } catch (_) {}
        });
        el.addEventListener('pointerleave', () => {
          try {
            animate(
              el,
              { x: 0, y: 0 },
              spring ? { type: spring, stiffness: 260, damping: 20 } : { duration: 0.25 }
            );
          } catch (_) {}
        });
      });
    }

    // 5. Smooth hardware-accelerated transition when switching Hero screenshot tabs
    const heroImg = document.getElementById('heroRealSystemImg');
    if (heroImg && animate) {
      document.querySelectorAll('[data-screen-tab]').forEach((tab) => {
        tab.addEventListener('click', () => {
          try {
            animate(heroImg, { opacity: [0.65, 1], scale: [0.992, 1] }, { duration: 0.28, easing: [0.16, 1, 0.3, 1] });
          } catch (_) {}
        });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window, document);
