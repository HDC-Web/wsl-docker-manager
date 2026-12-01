import { useState } from 'react'
import { Alert, Button, Card, Input, Space, Steps, Typography } from 'antd'
import { GithubOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { errorMessage, unwrap } from '../lib'
import { tr, useI18n } from '../i18n'
import { GITHUB_REPO_SLUG, GITHUB_REPO_URL } from '../../shared/github'

const { Text, Paragraph, Title } = Typography

interface StarGateProps {
  onVerified: () => void
}

/** 首次启动门禁：必须通过 GitHub 公开 API 校验已 Star 仓库后才进入主界面 */
export default function StarGate({ onVerified }: StarGateProps): React.JSX.Element {
  useI18n()
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const openRepo = (): void => {
    void unwrap(window.api.openExternal(GITHUB_REPO_URL))
      .catch((reason) => setError(errorMessage(reason)))
  }

  const verify = (): void => {
    setBusy(true)
    setError('')
    void unwrap(window.api.verifyGithubStar(username))
      .then(() => onVerified())
      .catch((reason) => setError(errorMessage(reason)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="star-gate">
      <Card className="star-gate-card" bordered={false}>
        <Space direction="vertical" size={20} style={{ width: '100%' }}>
          <Space align="center" size={12}>
            <GithubOutlined style={{ fontSize: 32, color: 'var(--app-accent, #1677ff)' }} />
            <Title level={3} style={{ margin: 0 }}>{tr('欢迎使用 WSL Docker 管理')}</Title>
          </Space>

          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {tr('首次使用需要先在 GitHub 上 Star 开源仓库，完成校验后才能进入软件。')}
          </Paragraph>

          <Steps
            direction="vertical"
            size="small"
            current={1}
            items={[
              {
                title: tr('打开仓库并点击 Star'),
                description: (
                  <Space direction="vertical" size={4}>
                    <Text code>{GITHUB_REPO_SLUG}</Text>
                    <Button type="link" style={{ padding: 0 }} onClick={openRepo}>
                      {tr('打开 GitHub 仓库')}
                    </Button>
                  </Space>
                )
              },
              {
                title: tr('填写 GitHub 用户名并校验'),
                description: tr('应用会通过 GitHub 公开 API 查询你的 Star 列表，不会保存密码或令牌。')
              }
            ]}
          />

          <Space.Compact style={{ width: '100%' }}>
            <Input
              value={username}
              placeholder={tr('请输入 GitHub 用户名')}
              autoComplete="off"
              onChange={(event) => { setUsername(event.target.value); setError('') }}
              onPressEnter={verify}
              disabled={busy}
            />
            <Button type="primary" loading={busy} disabled={!username.trim()} onClick={verify}>
              {tr('校验并进入')}
            </Button>
          </Space.Compact>

          {error && <Alert type="error" showIcon message={error} />}

          <Text type="secondary" style={{ fontSize: 12 }}>
            <SafetyCertificateOutlined /> {tr('校验通过后本机不再提示；网络异常时可重试。')}
          </Text>
        </Space>
      </Card>
    </div>
  )
}
