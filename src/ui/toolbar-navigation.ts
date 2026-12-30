/** Arrow keys move focus between the currently available toolbar buttons. */
export function bindToolbarNavigation(toolbar: HTMLElement): void {
  toolbar.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
        event.isComposing || event.keyCode === 229) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button:enabled'))
      .filter((button) => {
        if (button.closest('[hidden], [inert]')) return false;
        const style = button.ownerDocument.defaultView?.getComputedStyle(button);
        return style?.display !== 'none' && style?.visibility !== 'hidden';
      });
    const index = buttons.indexOf(toolbar.ownerDocument.activeElement as HTMLButtonElement);
    if (index === -1) return;
    const count = buttons.length;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'ArrowLeft': next = (index + count - 1) % count; break;
      case 'Home': next = 0; break;
      default: next = count - 1;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus({ preventScroll: true });
  });
}
