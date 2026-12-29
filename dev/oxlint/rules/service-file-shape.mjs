import path from 'node:path'

const SERVICES = '/src/main/services/'

const unwrapTypeExpression = (expression) => {
  while (
    expression &&
    ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'].includes(
      expression.type,
    )
  ) {
    expression = expression.expression
  }
  return expression
}

/**
 * The service name of a service's public file, or null for any other file.
 * `src/main/services/<name>.ts` and `src/main/services/**\/<dir>/<name>.ts`, where `<name>` is
 * `<dir>` or its singular, are public files. A base name with another dot (`.utils`, `.types`,
 * `.interface`, `.sql`, `.migrations`, `.test`) is not.
 */
export const serviceFileName = (filename) => {
  const normalized = path.resolve(filename).split(path.sep).join('/')
  const index = normalized.lastIndexOf(SERVICES)
  if (index === -1) return null

  const parts = normalized.slice(index + SERVICES.length).split('/')
  const match = /^([^.]+)\.ts$/.exec(parts.at(-1) ?? '')
  if (!match) return null

  const name = match[1]
  if (parts.length === 1) return name

  const directory = parts.at(-2)
  if (name === directory) return name
  if (directory.endsWith('s') && name === directory.slice(0, -1)) return name
  return null
}

const isInstanceOf = (className, expression) => {
  const value = unwrapTypeExpression(expression)
  if (value?.type === 'NewExpression') {
    return value.callee.type === 'Identifier' && value.callee.name === className
  }
  if (value?.type !== 'CallExpression') return false

  const callee = value.callee
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.object.name === className &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'getInstance'
  )
}

const isTypeOnlyExport = (node) =>
  node.exportKind === 'type' ||
  (node.specifiers.length > 0 && node.specifiers.every((item) => item.exportKind === 'type'))

const declaredName = (node) => {
  if (node.id?.type === 'Identifier') return node.id.name
  if (node.type === 'VariableDeclaration') {
    const ids = node.declarations.map((item) => (item.id.type === 'Identifier' ? item.id.name : ''))
    return ids.filter(Boolean).join(', ') || 'declaration'
  }
  return 'declaration'
}

export default {
  meta: {
    type: 'problem',
    messages: {
      type: "Move '{{id}}' to {{name}}.types.ts, or to packages/contracts/src/ when other layers share it. A service's public file holds only imports and one service.",
      helper:
        "Move '{{id}}' to {{name}}.utils.ts, or into the service's layer. A service's public file holds only imports and one service.",
      constant:
        "Move '{{id}}' to {{name}}.utils.ts when only this service folder reads it. When another layer or service does, a constant goes to packages/contracts/src/ and a function to the package for its topic in packages/. A service's public file holds only imports and one service.",
      state:
        "Move '{{id}}' into the service's layer, so each runtime gets its own. A service's public file holds no module-level mutable state.",
      extraService:
        "A service's public file holds one service: one `Context.Service` class with its layer (or a driver class, plus one const holding its instance, or one const object). Move '{{id}}' to a sibling file.",
      reexport:
        "Export only the service from a service's public file. Callers use the service's methods, and {{name}}.utils.ts holds helpers for the folder.",
      typeExport:
        "Don't export types from a service's public file. Callers get them from the service's methods' return types, or from packages/contracts/src/ when they need one by name.",
      defaultExport: "Export the service by name; a service's public file has no default export.",
      sideEffect:
        "Move this top-level statement into the service's layer. A service's public file runs no code at import.",
    },
  },
  create(context) {
    const name = serviceFileName(context.filename)
    if (name === null) return {}

    const report = (node, messageId, id = declaredName(node)) =>
      context.report({ node, messageId, data: { id, name } })

    return {
      Program(program) {
        const statements = program.body.map((statement) => {
          if (
            (statement.type === 'ExportNamedDeclaration' ||
              statement.type === 'ExportDefaultDeclaration') &&
            statement.declaration
          ) {
            return { statement, node: statement.declaration }
          }
          return { statement, node: statement }
        })

        const serviceClass = statements.find(
          ({ node }) => node.type === 'ClassDeclaration' && node.id,
        )?.node
        const className = serviceClass?.id.name ?? null
        const unitNames = new Set(className === null ? [] : [className])
        const localExports = []
        let hasObject = false
        let hasInstance = false

        for (const { statement, node } of statements) {
          if (statement.type === 'ImportDeclaration' || statement.type === 'EmptyStatement')
            continue

          if (statement.type === 'ExportDefaultDeclaration') {
            report(statement, 'defaultExport')
            continue
          }

          if (statement.type === 'ExportAllDeclaration') {
            report(statement, statement.exportKind === 'type' ? 'typeExport' : 'reexport')
            continue
          }

          if (statement.type === 'ExportNamedDeclaration' && !statement.declaration) {
            if (isTypeOnlyExport(statement)) report(statement, 'typeExport')
            else if (statement.source) report(statement, 'reexport')
            else localExports.push(statement)
            continue
          }

          switch (node.type) {
            case 'TSTypeAliasDeclaration':
            case 'TSInterfaceDeclaration':
            case 'TSEnumDeclaration':
            case 'TSModuleDeclaration':
            case 'TSDeclareFunction':
              report(node, 'type')
              break
            case 'FunctionDeclaration':
              report(node, 'helper')
              break
            case 'ClassDeclaration':
              if (node !== serviceClass) report(node, 'extraService')
              break
            case 'VariableDeclaration': {
              if (node.kind !== 'const') {
                report(node, 'state')
                break
              }
              if (node.declarations.length !== 1 || node.declarations[0].id.type !== 'Identifier') {
                report(node, 'constant')
                break
              }
              const [declarator] = node.declarations
              const init = unwrapTypeExpression(declarator.init)
              if (className !== null && isInstanceOf(className, init)) {
                if (hasInstance) {
                  report(node, 'extraService')
                } else {
                  hasInstance = true
                  unitNames.add(declarator.id.name)
                }
              } else if (init?.type === 'ObjectExpression') {
                if (className !== null || hasObject) {
                  report(node, 'extraService')
                } else {
                  hasObject = true
                  unitNames.add(declarator.id.name)
                }
              } else if (
                init?.type === 'ArrowFunctionExpression' ||
                init?.type === 'FunctionExpression'
              ) {
                report(node, 'helper')
              } else {
                report(node, 'constant')
              }
              break
            }
            default:
              report(statement, 'sideEffect')
          }
        }

        for (const statement of localExports) {
          const exportsService = statement.specifiers.every(
            (item) =>
              item.exportKind !== 'type' &&
              item.local.type === 'Identifier' &&
              unitNames.has(item.local.name),
          )
          if (!exportsService) report(statement, 'reexport')
        }
      },
    }
  },
}
