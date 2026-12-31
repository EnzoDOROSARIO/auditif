import { setup, types } from 'xstate';

type NoPayload = Record<never, never>;

export const speedMenuMachine = setup({
  schemas: {
    events: {
      closed: types<NoPayload>(),
      opened: types<NoPayload>(),
    },
  },
}).createMachine({
  initial: 'closed',
  states: {
    closed: {
      on: { opened: { target: 'open' } },
    },
    open: {
      on: { closed: { target: 'closed' } },
    },
  },
});
