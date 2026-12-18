export const projectFault = (message: string, httpStatus = 400, code = 'PROJECT_VALIDATION') => Object.assign(new Error(message), { httpStatus, statusCode:httpStatus, code });
