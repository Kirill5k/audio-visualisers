import { serveParts } from '../parallel-analysis.js';
import { measurePulsePart, joinPulseParts } from './pulse-analysis-core.js';

serveParts(self, { measure: measurePulsePart, join: joinPulseParts });
