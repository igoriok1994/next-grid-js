export interface Employee {
    id: string;
    /** Names from the top of the organization to this person. */
    path: string[];
    title: string;
    department: string;
    salary: number;
    startDate: Date;
}

type Person = readonly [name: string, title: string, salary: number, reports?: readonly Person[]];

const organization: Person = [
    'Erica Rogers',
    'CEO',
    240_000,
    [
        [
            'Malcolm Barrett',
            'CTO',
            190_000,
            [
                [
                    'Esther Baker',
                    'Engineering Manager',
                    140_000,
                    [
                        ['Brian Kelly', 'Senior Engineer', 120_000],
                        ['Nina Patel', 'Engineer', 98_000],
                        ['Owen Hughes', 'Engineer', 95_000],
                    ],
                ],
                ['Grace Kim', 'QA Lead', 110_000, [['Leo Martin', 'QA Engineer', 82_000]]],
            ],
        ],
        [
            'Julia Wood',
            'CFO',
            185_000,
            [
                ['Peter Lee', 'Controller', 125_000, [['Sara Novak', 'Accountant', 76_000]]],
                ['Diana Cruz', 'Financial Analyst', 88_000],
            ],
        ],
        [
            'Tom Fischer',
            'VP Sales',
            170_000,
            [
                ['Anna Berg', 'Account Executive', 92_000],
                ['Marco Rossi', 'Account Executive', 90_000],
            ],
        ],
    ],
];

const departments: Record<string, string> = {
    CEO: 'Management',
    CTO: 'Engineering',
    CFO: 'Finance',
    'VP Sales': 'Sales',
};

function flatten(person: Person, parentPath: string[], department: string, out: Employee[]): void {
    const [name, title, salary, reports = []] = person;
    const path = [...parentPath, name];
    const ownDepartment = departments[title] ?? department;
    out.push({
        id: `E${String(out.length + 1).padStart(3, '0')}`,
        path,
        title,
        department: ownDepartment,
        salary,
        startDate: new Date(Date.UTC(2015 + (out.length % 10), out.length % 12, 1)),
    });
    for (const report of reports) flatten(report, path, ownDepartment, out);
}

/** An organization chart: each row knows its path from the top. */
export function createEmployees(): Employee[] {
    const employees: Employee[] = [];
    flatten(organization, [], 'Management', employees);
    return employees;
}
