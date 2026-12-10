/*
========
Composable de rastreamento geométrico do Spotlight, ResizeObserver e atalhos de teclado (src/useSpotlightTracker.ts).
Isola a medição contínua do elemento alvo via requestAnimationFrame durante transições de layout,
a interpolação independente de taxa de atualização (60Hz/120Hz/144Hz+) do recorte SVG/anel/escudos,
o fechamento limpo do recorte durante isTransitioning, a observação de redimensionamento do DOM
e os atalhos de teclado.
========
*/
import {
  ref,
  computed,
  watch,
  onMounted,
  onUnmounted,
} from 'vue'
import { useTutorial } from './useTutorial'
import { calcularPosicaoCard } from './positioning'

// Propriedades CSS capazes de alterar posição ou dimensões de elementos (ignora hover de cor/sombra/opacidade)
const LAYOUT_TRANSITION_PROPS = new Set([
  'all',
  'transform',
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'top',
  'left',
  'right',
  'bottom',
  'inset',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'flex',
  'flex-basis',
  'font-size',
  'gap',
])

// Interface das propriedades recebidas do componente TutorialProvider.vue
export interface OpcoesRastreadorSpotlight {
  spotlightPadding?: number
  cardWidth?: number
  mobileSheetOnAuto?: boolean
  autoStart?: boolean
  startDelay?: number
}

/*
Gerencia a medição de coordenadas do elemento alvo, observadores de layout e eventos de janela/teclado.
Recebe: props (objeto reativo de props do TutorialProvider contendo padding, largura do card e opções de início).
Devolve: refs e computeds prontos para o template (cardRef, hasTargetBox, spotlightBox, displaySpotlightBox, spotlightBackdropPath e cardPosition).
Por que é usada: Retira toda a complexidade de loops requestAnimationFrame, ResizeObserver e listeners DOM de dentro do componente visual.
*/
export function useSpotlightTracker(props: OpcoesRastreadorSpotlight) {
  const {
    isActive,
    currentStepIndex,
    currentStep,
    isTransitioning,
    activeBreakpoint,
    isMobileViewport,
    globalOptions,
    startTutorial,
    nextStep,
    prevStep,
    endTutorial,
    resolveStepElements,
    getStepBoundingRect,
  } = useTutorial()

  // Referência ao elemento DOM do card flutuante para leitura dinâmica de altura (offsetHeight)
  const cardRef = ref<HTMLElement | null>(null)

  // Altura cacheada do card flutuante em pixels (lida só na troca de passo ou ResizeObserver)
  const cardHeight = ref(245)

  /*
  Define a referência do elemento HTML do card flutuante a partir do template.
  Recebe: el (Elemento DOM ou instância de componente passada pelo atributo :ref do Vue).
  Devolve: void.
  Por que é usada: Conecta o elemento real do card ao rastreador de altura e ResizeObserver sem disparar avisos de variável não lida no vue-tsc.
  */
  function setCardRef(el: unknown): void {
    cardRef.value = el instanceof HTMLElement ? el : null
    if (cardRef.value) {
      measureCardHeight()
    }
  }

  // Caixa delimitadora (DOMRect) atual do(s) elemento(s) alvo do passo ativo
  const targetRect = ref<DOMRect | null>(null)

  // Caixa interpolada em 60fps+ usada como fonte única para recorte SVG, anel e os 4 escudos
  const displaySpotlightBox = ref({ x: 0, y: 0, width: 0, height: 0 })
  let hasDisplaySpotlight = false

  // Dimensões atuais da janela de visualização (viewport) em pixels
  const viewportSize = ref({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? window.innerHeight : 768,
  })

  // Identificador do frame ativo de requestAnimationFrame e controle de delta-time
  let rafId: number | null = null
  let lastFrameTime = 0

  // Timestamp limite (performance.now) até quando o rastreamento contínuo de transição deve rodar
  let transitionEndTime = 0

  // Instância do ResizeObserver acoplada aos elementos alvo e ao próprio card do tutorial
  let resizeObserver: ResizeObserver | null = null

  // Espaçamento interno (em pixels) ao redor do elemento destacado pelo anel de spotlight
  const effectivePadding = computed(
    () =>
      currentStep.value?.spotlightPadding ??
      props.spotlightPadding ??
      globalOptions.value.spotlightPadding ??
      6
  )

  // Indica se o passo atual possui um elemento alvo visível com dimensões válidas na tela
  const hasTargetBox = computed(() => {
    return (
      !!currentStep.value?.target &&
      currentStep.value.placement !== 'center' &&
      !!targetRect.value &&
      targetRect.value.width > 0 &&
      targetRect.value.height > 0
    )
  })

  // Coordenadas finais do recorte do spotlight já somadas ao padding configurado
  const spotlightBox = computed(() => {
    if (!targetRect.value) return { x: 0, y: 0, width: 0, height: 0 }
    const pad = effectivePadding.value
    return {
      x: Math.max(2, targetRect.value.left - pad),
      y: Math.max(2, targetRect.value.top - pad),
      width: targetRect.value.width + pad * 2,
      height: targetRect.value.height + pad * 2,
    }
  })

  // Caminho SVG único (fill-rule="evenodd"): fecha o recorte durante isTransitioning ou passos centralizados
  const spotlightBackdropPath = computed(() => {
    const vw = viewportSize.value.w
    const vh = viewportSize.value.h
    const outer = `M 0 0 H ${vw} V ${vh} H 0 Z`

    if (isTransitioning.value || !hasTargetBox.value) {
      return outer
    }

    const { x, y, width, height } = displaySpotlightBox.value
    if (width <= 0 || height <= 0) {
      return outer
    }

    const r = Math.min(12, width / 2, height / 2)
    const right = x + width
    const bottom = y + height

    const cutout =
      `M ${x + r} ${y} ` +
      `H ${right - r} ` +
      `Q ${right} ${y} ${right} ${y + r} ` +
      `V ${bottom - r} ` +
      `Q ${right} ${bottom} ${right - r} ${bottom} ` +
      `H ${x + r} ` +
      `Q ${x} ${bottom} ${x} ${bottom - r} ` +
      `V ${y + r} ` +
      `Q ${x} ${y} ${x + r} ${y} Z`

    return `${outer} ${cutout}`
  })

  // Posição calculada do card e da seta indicadora com prevenção automática de colisão
  const cardPosition = computed(() =>
    calcularPosicaoCard({
      hasTargetBox: hasTargetBox.value,
      spotlightBox: spotlightBox.value,
      viewportW: viewportSize.value.w,
      viewportH: viewportSize.value.h,
      maxCardW:
        currentStep.value?.cardWidth ??
        props.cardWidth ??
        globalOptions.value.cardWidth ??
        370,
      cardHeight: cardHeight.value,
      requestedPlacement: currentStep.value?.placement || 'auto',
      isMobileViewport: isMobileViewport.value,
      useMobileSheet:
        props.mobileSheetOnAuto ?? globalOptions.value.mobileSheetOnAuto ?? true,
    })
  )

  /*
  Lê a altura real do card fora do loop de 60fps para evitar forced synchronous layout.
  Recebe: nada.
  Devolve: void.
  Por que é usada: Atualiza cardHeight apenas quando o passo muda ou o ResizeObserver detecta mudança real.
  */
  function measureCardHeight(): void {
    const nextCardH = cardRef.value?.offsetHeight
    if (nextCardH && Math.abs(cardHeight.value - nextCardH) >= 1) {
      cardHeight.value = nextCardH
    }
  }

  /*
  Zera a caixa visual interpolada quando o passo não possui elemento alvo destacado ou está em transição.
  Recebe: nada.
  Devolve: void.
  Por que é usada: Garante que o próximo passo já apareça encaixado no alvo certo sem arrastar da posição antiga.
  */
  function resetDisplaySpotlightBox(): void {
    hasDisplaySpotlight = false
    if (
      displaySpotlightBox.value.x !== 0 ||
      displaySpotlightBox.value.y !== 0 ||
      displaySpotlightBox.value.width !== 0 ||
      displaySpotlightBox.value.height !== 0
    ) {
      displaySpotlightBox.value = { x: 0, y: 0, width: 0, height: 0 }
    }
  }

  /*
  Interpola ou encaixa imediatamente o recorte visual do spotlight (SVG + anel + escudos).
  Recebe: snap (se true, posiciona imediatamente sem interpolação) e dtMs (intervalo entre frames em ms).
  Devolve: booleano indicando se ainda restam pixels para animar no próximo frame.
  Por que é usada: Garante velocidade idêntica e fluida em telas de 60Hz, 120Hz, 144Hz ou 240Hz.
  */
  function syncDisplaySpotlightBox(snap = false, dtMs = 16.67): boolean {
    if (isTransitioning.value || !hasTargetBox.value) {
      resetDisplaySpotlightBox()
      return false
    }

    const target = spotlightBox.value
    if (snap || !hasDisplaySpotlight) {
      displaySpotlightBox.value = { ...target }
      hasDisplaySpotlight = true
      return false
    }

    const cur = displaySpotlightBox.value
    const dx = target.x - cur.x
    const dy = target.y - cur.y
    const dw = target.width - cur.width
    const dh = target.height - cur.height

    if (
      Math.abs(dx) < 0.5 &&
      Math.abs(dy) < 0.5 &&
      Math.abs(dw) < 0.5 &&
      Math.abs(dh) < 0.5
    ) {
      if (
        cur.x !== target.x ||
        cur.y !== target.y ||
        cur.width !== target.width ||
        cur.height !== target.height
      ) {
        displaySpotlightBox.value = { ...target }
      }
      return false
    }

    const clampedDt = Math.min(Math.max(dtMs, 4), 50)
    const factor = 1 - Math.exp(-clampedDt / 45)

    displaySpotlightBox.value = {
      x: cur.x + dx * factor,
      y: cur.y + dy * factor,
      width: cur.width + dw * factor,
      height: cur.height + dh * factor,
    }
    return true
  }

  /*
  Atualiza imediatamente as dimensões da janela e recalcula o DOMRect do elemento alvo atual.
  Recebe: nada.
  Devolve: void.
  Por que é usada: Garante que o spotlight e o card acompanhem o botão destacado em tempo real sem forced reflow no card.
  */
  function measureTargetNow(): void {
    if (!isActive.value || isTransitioning.value) return

    const w = window.innerWidth
    const h = window.innerHeight
    if (viewportSize.value.w !== w || viewportSize.value.h !== h) {
      viewportSize.value = { w, h }
    }

    if (!currentStep.value?.target || currentStep.value.placement === 'center') {
      if (targetRect.value !== null) targetRect.value = null
      resetDisplaySpotlightBox()
      return
    }

    const nextRect = getStepBoundingRect(currentStep.value)
    const prev = targetRect.value
    if (prev !== nextRect) {
      const changed =
        !prev ||
        !nextRect ||
        Math.abs(prev.left - nextRect.left) >= 0.5 ||
        Math.abs(prev.top - nextRect.top) >= 0.5 ||
        Math.abs(prev.width - nextRect.width) >= 0.5 ||
        Math.abs(prev.height - nextRect.height) >= 0.5

      if (changed) {
        targetRect.value = nextRect
      }
    }

    if (!hasTargetBox.value) {
      resetDisplaySpotlightBox()
    } else if (!hasDisplaySpotlight) {
      syncDisplaySpotlightBox(true)
    }
  }

  /*
  Inicia uma janela temporária de atualização via requestAnimationFrame durante animações ou transições de layout.
  Recebe: durationMs (duração do acompanhamento em milissegundos; padrão 450ms).
  Devolve: void.
  Por que é usada: Mantém 60fps+ suaves enquanto um menu ou modal desliza, mas desliga o loop (0% CPU) assim que assenta.
  */
  function startTransitionTracking(durationMs = 450): void {
    if (!isActive.value || isTransitioning.value) return
    const nowInit = performance.now()
    transitionEndTime = Math.max(transitionEndTime, nowInit + durationMs)
    if (rafId !== null) return

    lastFrameTime = nowInit
    const tick = (now: number) => {
      if (!isActive.value || isTransitioning.value) {
        rafId = null
        return
      }
      const dt = now - lastFrameTime
      lastFrameTime = now

      measureTargetNow()
      const stillAnimating = syncDisplaySpotlightBox(false, dt)
      if (now < transitionEndTime || stillAnimating) {
        rafId = requestAnimationFrame(tick)
      } else {
        rafId = null
      }
    }
    rafId = requestAnimationFrame(tick)
  }

  /*
  Conecta o ResizeObserver aos elementos alvo do passo atual e ao card flutuante.
  Recebe: nada.
  Devolve: void.
  Por que é usada: Reage automaticamente caso o botão destacado ou o texto interno do card mude de tamanho.
  */
  function attachElementObserver(): void {
    if (resizeObserver) {
      resizeObserver.disconnect()
    }
    if (typeof ResizeObserver === 'undefined' || !isActive.value || isTransitioning.value) {
      return
    }

    resizeObserver = new ResizeObserver((entries) => {
      if (cardRef.value && entries.some((entry) => entry.target === cardRef.value)) {
        measureCardHeight()
      }
      startTransitionTracking(300)
    })

    const elements = resolveStepElements(currentStep.value)
    elements.forEach((el) => resizeObserver?.observe(el))

    if (cardRef.value) {
      resizeObserver.observe(cardRef.value)
    }
  }

  /*
  Aciona o rastreamento curto quando ocorrem eventos de scroll, resize ou transições CSS de layout na janela.
  Recebe: e (evento opcional disparado pela janela para filtrar animações internas e hovers de cor/sombra).
  Devolve: void.
  Por que é usada: Reposiciona o spotlight se o usuário rolar a página ou se uma gaveta lateral animar sem disparar em hover de botões.
  */
  function handleViewportEvent(e?: Event): void {
    if (!isActive.value || isTransitioning.value) return
    if (e && (e.type === 'transitionrun' || e.type === 'animationstart')) {
      if (e.target instanceof Element && e.target.closest('.v-tutorial-root')) {
        return
      }
      if (e.type === 'transitionrun' && 'propertyName' in e) {
        const prop = (e as TransitionEvent).propertyName
        if (prop && !LAYOUT_TRANSITION_PROPS.has(prop)) {
          return
        }
      }
    }
    startTransitionTracking(350)
  }

  /*
  Processa os atalhos de teclado globais do tutorial (Escape, ArrowRight e ArrowLeft).
  Recebe: e (KeyboardEvent disparado na janela).
  Devolve: void.
  Por que é usada: Permite navegação acessível por teclado impedindo que ArrowRight burle passos obrigatórios (wait-click).
  */
  function handleKeydown(e: KeyboardEvent): void {
    if (!isActive.value) return
    if (e.key === 'Escape') {
      endTutorial(true)
    } else if (e.key === 'ArrowRight' && currentStep.value?.mode !== 'wait-click') {
      nextStep()
    } else if (e.key === 'ArrowLeft') {
      prevStep()
    }
  }

  // Garante limpeza imediata da caixa interpolada sempre que o passo deixar de ter alvo
  watch(hasTargetBox, (temAlvo) => {
    if (!temAlvo || isTransitioning.value) {
      resetDisplaySpotlightBox()
    } else if (!hasDisplaySpotlight) {
      syncDisplaySpotlightBox(true)
    }
  })

  // Reinicia a medição e os observadores sempre que o estado ativo, transição, passo ou breakpoint mudar
  watch(
    () => [
      isActive.value,
      isTransitioning.value,
      currentStepIndex.value,
      activeBreakpoint.value,
      currentStep.value?.target,
      currentStep.value?.placement,
    ],
    () => {
      if (!isActive.value || isTransitioning.value) {
        resetDisplaySpotlightBox()
        if (rafId) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        resizeObserver?.disconnect()
        return
      }
      measureCardHeight()
      measureTargetNow()
      attachElementObserver()
      startTransitionTracking(450)
    },
    { immediate: true }
  )

  onMounted(() => {
    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('resize', handleViewportEvent, { passive: true })
    window.addEventListener('scroll', handleViewportEvent, {
      passive: true,
      capture: true,
    })
    window.addEventListener('transitionrun', handleViewportEvent, {
      passive: true,
      capture: true,
    })
    window.addEventListener('animationstart', handleViewportEvent, {
      passive: true,
      capture: true,
    })

    if (props.autoStart) {
      setTimeout(() => {
        startTutorial()
      }, props.startDelay ?? 400)
    }
  })

  onUnmounted(() => {
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('resize', handleViewportEvent)
    window.removeEventListener('scroll', handleViewportEvent, true)
    window.removeEventListener('transitionrun', handleViewportEvent, true)
    window.removeEventListener('animationstart', handleViewportEvent, true)
    if (rafId) cancelAnimationFrame(rafId)
    resizeObserver?.disconnect()
  })

  return {
    cardRef,
    setCardRef,
    targetRect,
    viewportSize,
    effectivePadding,
    hasTargetBox,
    spotlightBox,
    displaySpotlightBox,
    spotlightBackdropPath,
    cardPosition,
    measureTargetNow,
    startTransitionTracking,
  }
}