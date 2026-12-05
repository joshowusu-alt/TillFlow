type FieldValue = string | boolean;
export type MoneyFormDraft = { fields: Record<string, FieldValue>; attachmentRequired: boolean };

function editable(control: Element): control is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  return (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)
    && Boolean(control.name) && !control.disabled && !['hidden', 'password', 'submit', 'button', 'reset'].includes(control.type);
}

export function captureMoneyFormDraft(form: HTMLFormElement): MoneyFormDraft {
  const fields: Record<string, FieldValue> = {};
  let attachmentRequired = false;
  for (const control of Array.from(form.elements)) {
    if (!editable(control)) continue;
    if (control instanceof HTMLInputElement && control.type === 'file') {
      attachmentRequired ||= Boolean(control.files?.length);
      continue;
    }
    if (control instanceof HTMLInputElement && control.type === 'radio') {
      if (control.checked) fields[control.name] = control.value;
      continue;
    }
    fields[control.name] = control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value;
  }
  return { fields, attachmentRequired };
}

export function moneyDraftStorageKey(actor: string, scope: string, key: string) {
  return `tillflow:money-draft:${actor}:${scope}:${key}`;
}

export function sameMoneyDraftFields(a: MoneyFormDraft, b: MoneyFormDraft) {
  const entries = (draft: MoneyFormDraft) => Object.entries(draft.fields).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries(a)) === JSON.stringify(entries(b));
}

export function restoreMoneyFormDraft(form: HTMLFormElement, draft: MoneyFormDraft): boolean {
  let pending = false;
  for (const [name, value] of Object.entries(draft.fields)) {
    const controls = Array.from(form.elements).filter(control => editable(control) && control.name === name);
    const control = controls.find(c => !(c instanceof HTMLInputElement && c.type === 'radio') || c.value === value);
    if (!control || !editable(control)) { pending = true; continue; }
    const checked = control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type);
    if (control instanceof HTMLSelectElement && !Array.from(control.options).some(option => option.value === value)) {
      pending = true; continue;
    }
    const property = checked ? 'checked' : 'value';
    const next = checked ? control.type === 'radio' || Boolean(value) : String(value);
    const current = checked ? (control as HTMLInputElement).checked : control.value;
    if (current === next) continue;
    pending = true;
    if (checked && control instanceof HTMLInputElement) {
      control.click();
      continue;
    }
    const prototype = control instanceof HTMLInputElement ? HTMLInputElement.prototype
      : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, property)?.set?.call(control, next);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return !pending;
}
