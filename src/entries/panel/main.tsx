import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import type { DesignSystemReport, RuntimeMessage } from "../../shared/messages";
import { generateTailwindConfig } from "../../utils/tailwind";
import {
  Badge,
  Box,
  Button,
  ChakraProvider,
  Flex,
  Heading,
  HStack,
  SimpleGrid,
  Text,
  VStack,
} from "@chakra-ui/react";
import { theme } from "../../theme";

export function Swatch({ value }: { value: string }) {
  return (
    <HStack spacing="2">
      <Box
        w="6"
        h="6"
        borderRadius="xl"
        border="1px"
        borderColor="whiteAlpha.300"
        boxShadow="0 12px 30px rgba(0,0,0,0.30)"
        style={{ backgroundColor: value }}
      />
      <Text fontFamily="mono" fontSize="sm" color="whiteAlpha.900">
        {value}
      </Text>
    </HStack>
  );
}

export function ListBlock({
  title,
  items,
  render,
}: {
  title: string;
  items: Array<{ value: string; count: number }>;
  render?: (v: string) => React.ReactNode;
}) {
  return (
    <Box
      bg="whiteAlpha.200"
      border="1px"
      borderColor="whiteAlpha.300"
      borderRadius="18px"
      p="4"
      backdropFilter="blur(18px)"
    >
      <Flex align="baseline" justify="space-between" mb="3">
        <Heading size="sm" color="whiteAlpha.900">
          {title}
        </Heading>
        <Text fontSize="xs" color="whiteAlpha.700">
          {items.length}
        </Text>
      </Flex>
      <VStack spacing="2" align="stretch" maxH="240px" overflowY="auto" pr="2">
        {items.map((x) => (
          <Flex
            key={x.value}
            align="center"
            justify="space-between"
            gap="3"
            borderRadius="2xl"
            bg="blackAlpha.400"
            px="3"
            py="2"
            border="1px"
            borderColor="whiteAlpha.300"
          >
            <Box minW={0} flex="1">
              <Text noOfLines={1} fontSize="xs" color="whiteAlpha.800">
                {render ? render(x.value) : x.value}
              </Text>
            </Box>
            <Badge
              borderRadius="full"
              px="2"
              py="0.5"
              bg="whiteAlpha.200"
              border="1px"
              borderColor="whiteAlpha.300"
              fontSize="xs"
              color="whiteAlpha.800"
            >
              {x.count}
            </Badge>
          </Flex>
        ))}
      </VStack>
    </Box>
  );
}

export function PanelApp() {
  const tabId = useMemo(() => chrome.devtools.inspectedWindow.tabId, []);
  const [report, setReport] = useState<DesignSystemReport | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("loading");

  const refresh = useCallback(
    async (opts?: { showLoading?: boolean }) => {
      if (opts?.showLoading) setStatus("loading");
      const res = (await chrome.runtime.sendMessage({
        type: "adi:scan:get",
        tabId,
      })) as { ok: true; report: DesignSystemReport } | { ok: false };
      if (res.ok) {
        setReport(res.report);
        setStatus("idle");
        return;
      }
      setStatus("error");
    },
    [tabId],
  );

  useEffect(() => {
    let cancelled = false;
    void chrome.runtime
      .sendMessage({ type: "adi:scan:get", tabId })
      .then((res: { ok: true; report: DesignSystemReport } | { ok: false }) => {
        if (cancelled) return;
        if (res.ok) {
          setReport(res.report);
          setStatus("idle");
          return;
        }
        setStatus("error");
      });
    const onMessage = (msg: RuntimeMessage) => {
      if (msg.type === "adi:event:scan-updated" && msg.tabId === tabId)
        setReport(msg.report);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      cancelled = true;
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [tabId]);

  const tailwind = report ? generateTailwindConfig(report) : null;

  const copyTailwind = async () => {
    if (!tailwind) return;
    await navigator.clipboard.writeText(tailwind);
  };

  return (
    <Box minH="100vh" p="4">
      <Box
        borderRadius="18px"
        p="4"
        bg="whiteAlpha.200"
        border="1px"
        borderColor="whiteAlpha.300"
        mb="4"
        backdropFilter="blur(18px)"
      >
        <Flex align="center" justify="space-between" gap="3" wrap="wrap">
          <HStack spacing="3">
            <Box
              w="10"
              h="10"
              borderRadius="2xl"
              bgGradient="linear(to-br, blue.400, purple.400, teal.300)"
              boxShadow="0 18px 42px rgba(59,130,246,0.22)"
            />
            <Box>
              <Heading size="md" color="whiteAlpha.900">
                Design System
              </Heading>
              <Text fontSize="xs" color="whiteAlpha.700">
                Live scan for tab {tabId}
              </Text>
            </Box>
          </HStack>
          <HStack spacing="2">
            <Button size="sm" onClick={() => void refresh({ showLoading: true })}>
              Refresh
            </Button>
            <Button
              size="sm"
              colorScheme="blue"
              isDisabled={!tailwind}
              onClick={() => void copyTailwind()}
            >
              Copy Tailwind
            </Button>
          </HStack>
        </Flex>
      </Box>

      {status === "error" && (
        <Box
          borderRadius="18px"
          p="4"
          bg="whiteAlpha.200"
          border="1px"
          borderColor="whiteAlpha.300"
          mb="4"
          color="whiteAlpha.800"
        >
          Unable to read the page. Refresh the page and try again.
        </Box>
      )}

      {!report && status === "loading" && (
        <Box
          borderRadius="18px"
          p="4"
          bg="whiteAlpha.200"
          border="1px"
          borderColor="whiteAlpha.300"
          mb="4"
          color="whiteAlpha.800"
        >
          Scanning…
        </Box>
      )}

      {report && (
        <SimpleGrid columns={{ base: 1, lg: 2 }} spacing="4">
          <ListBlock
            title="Colors"
            items={report.colors.slice(0, 120)}
            render={(v) => <Swatch value={v} />}
          />
          <ListBlock title="Typography" items={report.fonts.slice(0, 60)} />
          <ListBlock
            title="Spacing Scale"
            items={report.spacing.slice(0, 80)}
          />
          <ListBlock title="Border Radius" items={report.radii.slice(0, 60)} />
          <Box gridColumn={{ lg: "1 / -1" }}>
            <ListBlock title="Shadows" items={report.shadows.slice(0, 60)} />
          </Box>
        </SimpleGrid>
      )}
    </Box>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChakraProvider theme={theme}>
      <PanelApp />
    </ChakraProvider>
  </StrictMode>,
);
