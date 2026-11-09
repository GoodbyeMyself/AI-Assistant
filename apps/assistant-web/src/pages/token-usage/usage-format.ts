/** 用量报表数值的展示格式。 */
/** 缺失数值时展示「未知」，避免表格出现 undefined。 */
export const number = (value: number | undefined) =>
    value === undefined ? "未知" : value.toLocaleString("zh-CN");
