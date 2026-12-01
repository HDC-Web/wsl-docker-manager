/** 内置 Dockerfile 模板与 .dockerignore 模板，供镜像制作项目快速起步 */

export interface BuildTemplate {
  key: string
  name: string
  description: string
  dockerfile: string
  dockerignore: string
}

const commonIgnore = `.git
.gitignore
node_modules
dist
build
target
*.log
.env
.env.*
.DS_Store
`

export const buildTemplates: BuildTemplate[] = [
  {
    key: 'node',
    name: 'Node.js 应用',
    description: '多阶段构建，npm ci 安装依赖，生产环境仅保留运行所需文件',
    dockerfile: `# 构建阶段
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# 运行阶段
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/index.js"]
`,
    dockerignore: `${commonIgnore}coverage
*.test.js
*.spec.js
`
  },
  {
    key: 'python',
    name: 'Python 应用',
    description: '基于 python:3.12-slim，安装 requirements.txt 并运行 app.py',
    dockerfile: `FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
EXPOSE 8000
CMD ["python", "app.py"]
`,
    dockerignore: `${commonIgnore}__pycache__/
*.pyc
.venv/
venv/
.pytest_cache/
`
  },
  {
    key: 'go',
    name: 'Go 应用',
    description: '多阶段构建，编译静态二进制并复制到 alpine 运行镜像',
    dockerfile: `# 构建阶段
FROM golang:1.22-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/app .

# 运行阶段
FROM alpine:3.20
WORKDIR /app
COPY --from=builder /out/app ./app
EXPOSE 8080
CMD ["./app"]
`,
    dockerignore: `${commonIgnore}*.md
`
  },
  {
    key: 'java',
    name: 'Java / Maven 应用',
    description: '多阶段构建，Maven 打包后使用 JRE 运行',
    dockerfile: `# 构建阶段
FROM maven:3.9-eclipse-temurin-21 AS builder
WORKDIR /build
COPY pom.xml ./
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q package -DskipTests

# 运行阶段
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=builder /build/target/*.jar ./app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
`,
    dockerignore: `${commonIgnore}.mvn/
`
  },
  {
    key: 'nginx',
    name: '前端静态站点 (Nginx)',
    description: '先构建前端产物，再由 nginx:alpine 提供静态服务',
    dockerfile: `# 构建阶段
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# 运行阶段
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
`,
    dockerignore: commonIgnore
  },
  {
    key: 'scratch',
    name: '空白 Dockerfile',
    description: '仅包含基础结构，从零开始编写',
    dockerfile: `FROM alpine:3.20
WORKDIR /app
COPY . .
EXPOSE 80
CMD ["sh"]
`,
    dockerignore: commonIgnore
  }
]

export const defaultDockerignore = commonIgnore
