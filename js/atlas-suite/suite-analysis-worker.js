import { serveParts } from '../parallel-analysis.js';
import { measureSuitePart, joinSuiteParts } from './suite-analysis-core.js';

serveParts(self, { measure: measureSuitePart, join: joinSuiteParts });
