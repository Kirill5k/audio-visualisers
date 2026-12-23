import { serveParts } from '../parallel-analysis.js';
import { measurePhosphorPart, joinPhosphorParts } from './phosphor-analysis-core.js';

serveParts(self, { measure: measurePhosphorPart, join: joinPhosphorParts });
