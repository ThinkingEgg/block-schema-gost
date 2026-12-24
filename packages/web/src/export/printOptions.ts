/** Параметры печати всего документа. Размеры листа и полей задаются в мм. */
export interface PrintOptions {
  paper: 'A4' | 'A3';
  frame: boolean;
  title: string;
  designation: string;
  author: string;
  reviewer: string;
  organization: string;
}

export function defaultPrintOptions(title: string): PrintOptions {
  return {
    paper: 'A4',
    frame: false,
    title,
    designation: '',
    author: '',
    reviewer: '',
    organization: '',
  };
}
