/** 提取单条 CSV 记录及其单元格来源，供草稿审阅定位。 */

export interface CsvCell {
    value: string;
    raw: string;
    startLine: number;
    endLine: number;
}

/** 读取一条有表头的 CSV 记录，保留引号与跨行字段的原始位置。 */
export function parseSingleRecordCsv(text: string): Array<CsvCell & { header: string }> {
    const source = text.replace(/^\uFEFF/, "");
    const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
    const rows: CsvCell[][] = [];
    let row: CsvCell[] = [];
    let offset = 0;
    let line = 1;

    // 用粘连匹配从当前位置读取，避免跳过格式错误的字段。
    while (offset < source.length || row.length > 0) {
        field.lastIndex = offset;
        const match = field.exec(source);
        if (!match) {
            throw new Error(`CSV 第 ${line} 行格式不正确。`);
        }

        const [, quoted, unquoted, delimiter = ""] = match;
        const raw = match[0].slice(0, match[0].length - delimiter.length);
        const endLine = line + (raw.match(/\r\n|\r|\n/g)?.length ?? 0);
        row.push({
            value: quoted?.replace(/""/g, '"') ?? unquoted ?? "",
            raw,
            startLine: line,
            endLine,
        });
        offset = field.lastIndex;
        line = endLine;

        if (delimiter !== ",") {
            rows.push(row);
            row = [];
            line += 1;
            if (rows.length > 2) {
                throw new Error("CSV 只能包含一条数据记录。");
            }
        }
    }

    const [headers, values] = rows;
    if (!headers || !values || headers.length !== values.length) {
        throw new Error("CSV 需要一行表头和一条列数相同的数据记录。");
    }

    const names = headers.map(({ value }) => value.trim());
    if (names.includes("") || new Set(names).size !== names.length) {
        throw new Error("CSV 表头不能为空或重复。");
    }

    return values.map((cell, index) => ({ ...cell, header: names[index]! }));
}
