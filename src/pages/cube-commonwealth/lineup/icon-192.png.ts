import type { APIRoute } from 'astro';
import { iconResponse } from './_icon';

export const GET: APIRoute = () => iconResponse('icon-192.png');
