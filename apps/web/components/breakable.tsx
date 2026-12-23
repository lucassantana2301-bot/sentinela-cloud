import { Fragment } from 'react';

/** Um nome comprido quebra depois de um separador, e não no meio de uma palavra. */
export function breakable(name: string) {
  return name.split(/(?<=[@._/])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
