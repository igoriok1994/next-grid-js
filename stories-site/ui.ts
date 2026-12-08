// Small DOM helpers for the examples' toolbars. They are plain DOM; use your own UI instead.

export function button(label: string, onClick: () => void): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.addEventListener('click', onClick);
    return element;
}

export function textInput(label: string, onInput: (value: string) => void): HTMLInputElement {
    const element = document.createElement('input');
    element.type = 'search';
    element.placeholder = label;
    element.setAttribute('aria-label', label);
    element.addEventListener('input', () => onInput(element.value));
    return element;
}

export function select(
    label: string,
    options: readonly string[],
    onChange: (value: string) => void,
): HTMLSelectElement {
    const element = document.createElement('select');
    element.setAttribute('aria-label', label);
    element.append(...options.map((option) => new Option(option, option)));
    element.addEventListener('change', () => onChange(element.value));
    return element;
}

export function checkbox(label: string, onChange: (checked: boolean) => void): HTMLLabelElement {
    const wrapper = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => onChange(input.checked));
    wrapper.append(input, ` ${label}`);
    return wrapper;
}

/** A polite live region for the example's status line. */
export function status(text = ''): HTMLSpanElement {
    const element = document.createElement('span');
    element.className = 'site-story-status';
    element.setAttribute('role', 'status');
    element.textContent = text;
    return element;
}
