/*
========
Suíte de testes dos componentes Vue <TutorialProvider> e <VTutorialStep> (tests/components.spec.ts).
Valida o registro declarativo de passos no template, sincronização reativa de props,
teleporte de conteúdo de slot, atalhos de teclado (Escape, ArrowRight, ArrowLeft),
modo Headless UI, consistência entre recorte SVG/anel/escudos e estado visual de transição.
========
*/
import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, ref, nextTick } from 'vue'
import { TutorialProvider, VTutorialStep, useTutorial } from '../src/index'
import { resetarEstadoGlobalTutorial, criarElementoAlvoNoDom } from './helpers'

describe('Escopo: Componentes <TutorialProvider> e <VTutorialStep> (TutorialProvider.vue / TutorialStep.vue)', () => {
  beforeEach(() => {
    resetarEstadoGlobalTutorial()
  })

  it('Deve registrar passos declarativos via <VTutorialStep>, teleportar o slot padrão e atualizar props reativamente', async () => {
    const tituloReativo = ref('Bem-vindo ao Sistema')
    const mostrarSegundoPasso = ref(true)

    const AppDeclarativo = defineComponent({
      components: { TutorialProvider, VTutorialStep },
      setup() {
        return { tituloReativo, mostrarSegundoPasso }
      },
      template: `
        <TutorialProvider>
          <VTutorialStep id="passo-decl-1" :title="tituloReativo" mode="info" placement="center">
            <p id="paragrafo-teleportado">Texto vindo do slot do passo 1</p>
          </VTutorialStep>

          <VTutorialStep
            v-if="mostrarSegundoPasso"
            id="passo-decl-2"
            title="Segundo Passo"
            mode="info"
            placement="center"
          />
        </TutorialProvider>
      `,
    })

    const wrapper = mount(AppDeclarativo, { attachTo: document.body })
    const { startTutorial, steps, currentStep } = useTutorial()

    await startTutorial(undefined, true)
    await nextTick()
    await nextTick()

    expect(steps.value).toHaveLength(2)
    expect(currentStep.value?.title).toBe('Bem-vindo ao Sistema')
    expect(document.getElementById('paragrafo-teleportado')?.textContent).toBe(
      'Texto vindo do slot do passo 1'
    )

    // Altera o título reativamente e verifica se o passo atual reflete a mudança no DOM
    tituloReativo.value = 'Título Atualizado em Tempo Real'
    await nextTick()
    expect(currentStep.value?.title).toBe('Título Atualizado em Tempo Real')
    expect(document.body.querySelector('.v-tutorial-title')?.textContent).toBe(
      'Título Atualizado em Tempo Real'
    )

    // Desmonta o segundo passo via v-if e verifica se foi removido da fila declarativa
    mostrarSegundoPasso.value = false
    await nextTick()
    expect(steps.value).toHaveLength(1)

    wrapper.unmount()
  })

  it('Deve navegar com ArrowRight/ArrowLeft, bloquear ArrowRight em modo wait-click e fechar com Escape', async () => {
    criarElementoAlvoNoDom({ id: 'alvo-obrigatorio' })

    const AppTeclado = defineComponent({
      components: { TutorialProvider, VTutorialStep },
      template: `
        <TutorialProvider>
          <VTutorialStep id="p1" title="Passo Informativo" mode="info" placement="center" />
          <VTutorialStep id="p2" title="Passo Obrigatório" mode="wait-click" target="#alvo-obrigatorio" />
        </TutorialProvider>
      `,
    })

    const wrapper = mount(AppTeclado, { attachTo: document.body })
    const { startTutorial, currentStep, isActive } = useTutorial()

    await startTutorial(undefined, true)
    expect(currentStep.value?.id).toBe('p1')

    // ArrowRight deve avançar do passo 1 (info) para o passo 2 (wait-click)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await new Promise((r) => setTimeout(r, 40))
    await nextTick()
    expect(currentStep.value?.id).toBe('p2')

    // No passo 2 (wait-click), ArrowRight NÃO pode burlar o clique obrigatório
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await new Promise((r) => setTimeout(r, 40))
    expect(currentStep.value?.id).toBe('p2')
    expect(isActive.value).toBe(true)

    // ArrowLeft deve permitir voltar ao passo 1
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await new Promise((r) => setTimeout(r, 40))
    await nextTick()
    expect(currentStep.value?.id).toBe('p1')

    // Escape deve encerrar o tutorial imediatamente
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(isActive.value).toBe(false)

    wrapper.unmount()
  })

  it('Deve suportar modo Headless (:unstyled="true") e renderização customizada via Scoped Slot #card', async () => {
    const AppHeadless = defineComponent({
      components: { TutorialProvider, VTutorialStep },
      template: `
        <TutorialProvider :unstyled="true">
          <VTutorialStep id="headless-1" title="Título Headless" mode="info" placement="center" />

          <template #card="{ step, stepIndex, totalSteps, nextStep }">
            <div id="meu-card-headless">
              <span id="contador-headless">{{ stepIndex + 1 }}/{{ totalSteps }}</span>
              <h2 id="titulo-headless">{{ step?.title }}</h2>
              <button id="btn-avancar-headless" @click="nextStep">Avançar Custom</button>
            </div>
          </template>
        </TutorialProvider>
      `,
    })

    const wrapper = mount(AppHeadless, { attachTo: document.body })
    const { startTutorial, isActive } = useTutorial()

    await startTutorial(undefined, true)
    await nextTick()

    expect(document.querySelector('.v-tutorial-root')).toBeNull()
    expect(document.getElementById('titulo-headless')?.textContent).toBe('Título Headless')
    expect(document.getElementById('contador-headless')?.textContent).toBe('1/1')

    const btnAvancar = document.getElementById('btn-avancar-headless') as HTMLButtonElement
    btnAvancar.click()
    await nextTick()

    expect(isActive.value).toBe(false)

    wrapper.unmount()
  })

  it('Deve manter recorte SVG, anel e escudos de clique sincronizados ao avançar, voltar e retornar para passo centralizado', async () => {
    criarElementoAlvoNoDom({
      id: 'btn-sync-1',
      x: 100,
      y: 150,
      width: 120,
      height: 40,
    })
    criarElementoAlvoNoDom({
      id: 'btn-sync-2',
      x: 420,
      y: 320,
      width: 160,
      height: 50,
    })

    const AppSync = defineComponent({
      components: { TutorialProvider, VTutorialStep },
      template: `
        <TutorialProvider :spotlight-padding="6">
          <VTutorialStep id="sync-centro" title="Centro" mode="info" placement="center" />
          <VTutorialStep id="sync-alvo-1" title="Alvo 1" mode="info" target="#btn-sync-1" />
          <VTutorialStep id="sync-alvo-2" title="Alvo 2" mode="info" target="#btn-sync-2" />
        </TutorialProvider>
      `,
    })

    const wrapper = mount(AppSync, { attachTo: document.body })
    const { startTutorial, nextStep, prevStep } = useTutorial()

    const verificarConsistenciaAlvo = (x: number, y: number, w: number, h: number) => {
      const ring = document.querySelector('.v-tutorial-spotlight-ring') as HTMLElement | null
      const shields = Array.from(
        document.querySelectorAll('.v-tutorial-click-shield')
      ) as HTMLElement[]
      const path = document.querySelector('.v-tutorial-backdrop-path')

      expect(ring).not.toBeNull()
      expect(shields).toHaveLength(4)
      expect(path).not.toBeNull()

      expect(ring!.style.transform).toBe(`translate3d(${x}px, ${y}px, 0)`)
      expect(ring!.style.width).toBe(`${w}px`)
      expect(ring!.style.height).toBe(`${h}px`)

      // Os 4 escudos devem cercar exatamente a mesma área do anel (nunca separados)
      expect(shields[0].style.height).toBe(`${y}px`)
      expect(shields[1].style.top).toBe(`${y + h}px`)
      expect(shields[2].style.width).toBe(`${x}px`)
      expect(shields[3].style.left).toBe(`${x + w}px`)

      // O path SVG deve conter o recorte interno arredondado (Q) nas mesmas coordenadas
      const d = path!.getAttribute('d') || ''
      expect(d).toContain('Q')
      expect(d).toContain(`${x + 12} ${y}`)
    }

    // 1. Passo centralizado: sem anel, sem escudos e SVG sem recorte interno
    await startTutorial(undefined, true)
    await nextTick()
    expect(document.querySelector('.v-tutorial-spotlight-ring')).toBeNull()
    expect(document.querySelectorAll('.v-tutorial-click-shield')).toHaveLength(0)
    expect(document.querySelector('.v-tutorial-backdrop-path')?.getAttribute('d')).not.toContain('Q')

    // 2. Avança para Alvo 1 (100-6=94, 150-6=144, 120+12=132, 40+12=52)
    await nextStep()
    await nextTick()
    verificarConsistenciaAlvo(94, 144, 132, 52)

    // 3. Avança para Alvo 2 (420-6=414, 320-6=314, 160+12=172, 50+12=62)
    await nextStep()
    await nextTick()
    verificarConsistenciaAlvo(414, 314, 172, 62)

    // 4. Volta para Alvo 1: anel, escudos e recorte SVG devem voltar juntos sem rastro
    await prevStep()
    await nextTick()
    verificarConsistenciaAlvo(94, 144, 132, 52)

    // 5. Volta para o passo centralizado: recorte SVG, anel e escudos devem sumir completamente
    await prevStep()
    await nextTick()
    expect(document.querySelector('.v-tutorial-spotlight-ring')).toBeNull()
    expect(document.querySelectorAll('.v-tutorial-click-shield')).toHaveLength(0)
    expect(document.querySelector('.v-tutorial-backdrop-path')?.getAttribute('d')).not.toContain('Q')

    wrapper.unmount()
  })

  it('Deve exibir estado de transição (ocultando o passo antigo e fechando o recorte SVG) enquanto aguarda carregamento assíncrono do próximo passo', async () => {
    criarElementoAlvoNoDom({
      id: 'btn-trans-1',
      x: 80,
      y: 120,
      width: 100,
      height: 40,
    })
    criarElementoAlvoNoDom({
      id: 'btn-trans-2',
      x: 360,
      y: 260,
      width: 140,
      height: 44,
    })

    let liberarTransicao!: () => void
    const bloqueioAssincrono = () =>
      new Promise<void>((resolve) => {
        liberarTransicao = resolve
      })

    const AppTransicao = defineComponent({
      components: { TutorialProvider, VTutorialStep },
      setup() {
        return { bloqueioAssincrono }
      },
      template: `
        <TutorialProvider :spotlight-padding="6">
          <VTutorialStep id="t1" title="Passo 1" mode="info" target="#btn-trans-1" />
          <VTutorialStep
            id="t2"
            title="Passo 2"
            mode="info"
            target="#btn-trans-2"
            :before-enter="bloqueioAssincrono"
          />
        </TutorialProvider>
      `,
    })

    const wrapper = mount(AppTransicao, { attachTo: document.body })
    const { startTutorial, nextStep } = useTutorial()

    await startTutorial(undefined, true)
    await nextTick()
    expect(document.querySelector('.v-tutorial-spotlight-ring')).not.toBeNull()

    // Dispara nextStep sem aguardar ainda para inspecionar o estado intermediário de transição
    const promessaAvanco = nextStep()
    await nextTick()

    const root = document.querySelector('.v-tutorial-root')
    expect(root?.classList.contains('is-transitioning')).toBe(true)
    expect(document.querySelector('.v-tutorial-transition-loader')).not.toBeNull()
    expect(document.querySelector('.v-tutorial-spotlight-ring')).toBeNull()
    expect(document.querySelector('.v-tutorial-backdrop-path')?.getAttribute('d')).not.toContain('Q')

    // Libera o carregamento do passo 2 e confirma que o novo spotlight entra limpo no alvo 2
    liberarTransicao()
    await promessaAvanco
    await nextTick()

    expect(root?.classList.contains('is-transitioning')).toBe(false)
    expect(document.querySelector('.v-tutorial-transition-loader')).toBeNull()
    const ring = document.querySelector('.v-tutorial-spotlight-ring') as HTMLElement | null
    expect(ring?.style.transform).toBe('translate3d(354px, 254px, 0)')

    wrapper.unmount()
  })
})