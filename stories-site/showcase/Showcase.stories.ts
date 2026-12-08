import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { budgetPlanner } from './budget-planner';
import budgetPlannerCode from './budget-planner.ts?raw';
import { hierarchicalPortfolio } from './hierarchical-portfolio';
import hierarchicalPortfolioCode from './hierarchical-portfolio.ts?raw';
import { ordersShowcase } from './orders';
import ordersCode from './orders.ts?raw';
import { projectPortfolio } from './project-portfolio';
import projectPortfolioCode from './project-portfolio.ts?raw';
import { releaseControl } from './release-control';
import releaseControlCode from './release-control.ts?raw';
import { shipmentOperations } from './shipment-operations';
import shipmentOperationsCode from './shipment-operations.ts?raw';
import { supportQueue } from './support-queue';
import supportQueueCode from './support-queue.ts?raw';
import { teamCapacity } from './team-capacity';
import teamCapacityCode from './team-capacity.ts?raw';

const meta: Meta = {
    title: 'Showcase',
};
export default meta;

const height = 480;

export const Orders = exampleStory(ordersShowcase, ordersCode, { height });

export const SupportQueue = {
    name: 'Support queue',
    ...exampleStory(supportQueue, supportQueueCode, { height }),
};

export const TeamCapacity = {
    name: 'Team capacity',
    ...exampleStory(teamCapacity, teamCapacityCode, { height }),
};

export const BudgetPlanner = {
    name: 'Budget planner',
    ...exampleStory(budgetPlanner, budgetPlannerCode, { height }),
};

export const ReleaseControl = {
    name: 'Release control',
    ...exampleStory(releaseControl, releaseControlCode, { height }),
};

export const ProjectPortfolio = {
    name: 'Project portfolio',
    ...exampleStory(projectPortfolio, projectPortfolioCode, { height }),
};

export const PortfolioByDepartment = {
    name: 'Portfolio by department',
    ...exampleStory(hierarchicalPortfolio, hierarchicalPortfolioCode, { height }),
};

export const ShipmentOperations = {
    name: 'Shipment operations',
    ...exampleStory(shipmentOperations, shipmentOperationsCode, { height }),
};
