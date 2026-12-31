import { Fragment } from 'react';

/**
 * An answer as a model wrote it. Models are told not to use Markdown, and small
 * ones do anyway, so bold, headings and bullets are shown as such. Everything
 * is put on the page as text, so nothing a model writes can load or link
 * anywhere.
 */
export function AnswerText(props: { text: string }) {
  return (
    <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
      {lines(props.text).map(({ text, heading }, i) => (
        <Fragment key={i}>
          {i > 0 && '\n'}
          {heading ? <strong>{withoutBold(text)}</strong> : bolded(text)}
        </Fragment>
      ))}
    </p>
  );
}

/** The same, for copying: without the marks. */
export const plainAnswer = (text: string) =>
  lines(text)
    .map((line) => withoutBold(line.text))
    .join('\n');

const BOLD = /\*\*(?=\S)(.+?)(?<=\S)\*\*/;

const lines = (text: string) =>
  text.split('\n').map((line) => {
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    return heading
      ? { text: heading[1]!, heading: true }
      : { text: line.replace(/^(\s*)[*-]\s+/, '$1• '), heading: false };
  });

const withoutBold = (text: string) => text.replace(new RegExp(BOLD, 'g'), '$1');

/** Split on the marks, every other part is what was between them. */
const bolded = (text: string) =>
  text.split(BOLD).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
