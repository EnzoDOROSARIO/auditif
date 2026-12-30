import { createActorContext } from '@xstate/react';
import { playerMachine } from './playerMachine.ts';

export const PlayerContext = createActorContext(playerMachine);
