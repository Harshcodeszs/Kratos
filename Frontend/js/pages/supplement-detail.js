// Supplement detail
import { requireAuth } from '../core/auth.js';
import { mountSidebar } from '../components/sidebar.js';

requireAuth();
mountSidebar('supplements');
