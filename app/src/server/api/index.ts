import { compile } from './router';
import { calendarRoutes } from './calendar';
import { customerRoutes } from './customers';
import { catalogRoutes } from './catalog';
import { settingsRoutes } from './settings';
import { opsRoutes } from './ops';
import { reportRoutes } from './reports';
import { dataRoutes } from './data';

export const ALL_ROUTES = [...calendarRoutes, ...customerRoutes, ...catalogRoutes, ...settingsRoutes, ...opsRoutes, ...reportRoutes, ...dataRoutes];
export const TABLE = compile(ALL_ROUTES);
