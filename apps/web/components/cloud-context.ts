'use client';

import { createContext, use } from 'react';
import type { Cloud } from '../lib/cloud';
import { cloudOf } from '../lib/cloud';

/** A nuvem da varredura em tela. */
export const CloudContext = createContext<Cloud>(cloudOf('gcp'));

export const useCloud = (): Cloud => use(CloudContext);
