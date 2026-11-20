import { enM3 } from './en-m3';
import { enM4 } from './en-m4';
import { registerMessages } from './index';

/**
 * Shipments, exceptions (M3) and returns (M4) strings, registered by the lazy screens that use
 * them (R-031): import this module first in any file that calls `t()` with one of their keys.
 */
registerMessages(enM3);
registerMessages(enM4);
