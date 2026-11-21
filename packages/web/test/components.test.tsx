// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticsPanel } from '../src/components/DiagnosticsPanel';
import { Notice } from '../src/components/Notice';
import { SettingsMenu } from '../src/components/SettingsMenu';
import { EditorStore } from '../src/store/EditorStore';
import { renderScheme } from '../src/store/derive';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DiagnosticsPanel', () => {
  it('показывает ошибки текста и передаёт позицию при клике', () => {
    const store = new EditorStore();
    store.setText('алгоритм "x":\n  процесс\n');
    const state = store.getState();
    const rendered = renderScheme(state.doc, state.activeSchemeId);
    const onReveal = vi.fn();
    render(
      <DiagnosticsPanel
        textDiagnostics={state.textDiagnostics}
        rendered={rendered}
        onReveal={onReveal}
        onSelectBlock={vi.fn()}
      />,
    );
    expect(screen.getByText(/ошибки: [1-9]/)).toBeTruthy();
    const position = state.textDiagnostics.find((d) => d.line !== undefined);
    expect(position).toBeDefined();
    fireEvent.click(
      screen.getByRole('button', { name: `${position?.line}:${position?.column ?? 1}` }),
    );
    expect(onReveal).toHaveBeenCalledWith(position);
  });

  it('без замечаний выводит пустое сообщение', () => {
    const store = new EditorStore();
    const state = store.getState();
    render(
      <DiagnosticsPanel
        textDiagnostics={state.textDiagnostics}
        rendered={renderScheme(state.doc, state.activeSchemeId)}
        onReveal={vi.fn()}
        onSelectBlock={vi.fn()}
      />,
    );
    expect(screen.getByText('Замечаний нет.')).toBeTruthy();
  });
});

describe('SettingsMenu', () => {
  it('смена настройки — операция setSetting: текст получает строку настроек', () => {
    const store = new EditorStore();
    render(<SettingsMenu state={store.getState()} store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    fireEvent.change(screen.getByLabelText('Нотация'), { target: { value: 'code' } });
    expect(store.getState().doc.settings.notation).toBe('code');
    expect(store.getState().text).toContain('нотация: код');
  });

  it('заголовок применяется при потере фокуса и печатается в документ', () => {
    const store = new EditorStore();
    render(<SettingsMenu state={store.getState()} store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    const input = screen.getByLabelText('Заголовок');
    fireEvent.change(input, { target: { value: 'Лаб. 1' } });
    fireEvent.blur(input);
    expect(store.getState().doc.title).toBe('Лаб. 1');
    expect(store.getState().text.startsWith('документ "Лаб. 1"')).toBe(true);
  });
});

describe('Notice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('информационное уведомление закрывается само, ошибка остаётся', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Notice notice={{ kind: 'info', text: 'готово' }} onClose={onClose} />,
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<Notice notice={{ kind: 'error', text: 'беда' }} onClose={onClose} />);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
